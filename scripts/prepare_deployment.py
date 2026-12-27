"""Generate private initial accounts for an organization or a pilot.

Use --accounts-only for an operator-managed host. The original no-argument
command also prepares Railway variables using the selected provider settings.
Each mode keeps its own credentials on repeat runs.
"""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path

from scione.auth.passwords import generated_password
from scione.config import EXPLICIT_MODEL_PROVIDERS, PROVIDERS, ConfigurationError, Settings

ROOT = Path(__file__).resolve().parents[1]
PRIVATE = ROOT / "local_data" / "deployment" / "private"


def write_private(path: Path, value) -> None:
    if path.is_symlink() or any(parent.is_symlink() for parent in path.parents):
        raise ValueError("Deployment secrets must not use symlinks.")
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    path.parent.chmod(0o700)
    temporary = path.with_suffix(path.suffix + ".pending")
    descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8") as stream:
            json.dump(value, stream, indent=2, ensure_ascii=False)
            stream.write("\n")
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


def deployment_accounts(path: Path, *, lab_name: str | None = None) -> list[dict]:
    if path.is_symlink() or any(parent.is_symlink() for parent in path.parents):
        raise ValueError("Deployment secrets must not use symlinks.")
    if path.exists():
        accounts = json.loads(path.read_bytes())
        from scione.auth.bootstrap import BootstrapAccount

        if not isinstance(accounts, list) or not accounts:
            raise ValueError("Expected a nonempty list of initial accounts.")
        for account in accounts:
            current = BootstrapAccount.model_validate(account)
            if lab_name and (current.lab_name != lab_name or current.seed_development_lab):
                raise ValueError("This account file belongs to a different setup.")
        return accounts
    definitions = [
        ("admin", "Platform administrator", "maintainer", "Lab 1", True),
        ("lab1", "Lab 1 user", "lab", "Lab 1", False),
        ("lab2", "Lab 2 user", "lab", "Lab 2", True),
        ("lab3", "Lab 3 user", "lab", "Lab 3", True),
        ("lab4", "Lab 4 user", "lab", "Lab 4", True),
    ]
    if lab_name:
        definitions = [
            ("admin", "Platform administrator", "maintainer", lab_name, False),
            ("reviewer", "Lab reviewer", "lab", lab_name, False),
        ]
    accounts = [
        {
            "username": name, "password": generated_password(), "display_name": display,
            "role": role, "lab_name": lab, "seed_development_lab": seed,
        }
        for name, display, role, lab, seed in definitions
    ]
    write_private(path, accounts)
    return accounts


def deployment_variables(settings: Settings, accounts: list[dict]) -> dict[str, str]:
    provider = settings.model_provider
    if provider not in PROVIDERS:
        raise ValueError("Choose a supported server inference provider.")
    try:
        key = settings.require_api_key(provider)
        model = settings.require_model(provider)
    except ConfigurationError as exc:
        raise ValueError(str(exc)) from None
    values = {
        "SCIONE_ENVIRONMENT": "production",
        "SCIONE_AUTH_ENABLED": "true",
        "SCIONE_WORKSPACE_DIR": "/data",
        "PORT": "8080",
        "SCIONE_DATABASE_URL": "${{MySQL.MYSQL_URL}}",
        "SCIONE_BOOTSTRAP_ACCOUNTS": json.dumps(accounts, separators=(",", ":")),
        "MODEL_PROVIDER": provider,
        "SCIONE_SINGLE_ATTEMPT_MODE": "true",
        "SCIONE_CUSTOMER_INPUT_CHARACTER_LIMIT": str(
            settings.scione_customer_input_character_limit
        ),
        "SCIONE_MATCHING_INPUT_CHARACTER_LIMIT": str(
            settings.scione_matching_input_character_limit
        ),
        f"{provider.upper()}_MODEL": model,
        f"{provider.upper()}_TIMEOUT_SECONDS": str(
            getattr(settings, f"{provider}_timeout_seconds")
        ),
    }
    if key:
        values[f"{provider.upper()}_API_KEY"] = key
    if provider == "compatible":
        values.update(
            COMPATIBLE_BASE_URL=settings.compatible_base_url,
            COMPATIBLE_AUTH=settings.compatible_auth,
            COMPATIBLE_OUTPUT_MODE=settings.compatible_output_mode,
            COMPATIBLE_TOKEN_FIELD=settings.compatible_token_field,
            COMPATIBLE_ALLOW_DOCKER_HTTP=str(settings.compatible_allow_docker_http).lower(),
        )
        if settings.compatible_ca_file:
            values["COMPATIBLE_CA_FILE"] = settings.compatible_ca_file
    if provider == "azure_openai":
        values["AZURE_OPENAI_DEPLOYMENT"] = values.pop("AZURE_OPENAI_MODEL")
        values["AZURE_OPENAI_ENDPOINT"] = settings.azure_openai_endpoint
    if provider not in EXPLICIT_MODEL_PROVIDERS:
        values[f"{provider.upper()}_TEMPERATURE"] = "0.0"
    if provider == "groq":
        values["GROQ_MAX_RETRIES"] = "0"
        values["GROQ_MAX_COMPLETION_TOKENS"] = str(settings.groq_max_completion_tokens)
        values["GROQ_REASONING_EFFORT"] = settings.groq_reasoning_effort
    else:
        values[f"{provider.upper()}_MAX_OUTPUT_TOKENS"] = str(
            getattr(settings, f"{provider}_max_output_tokens")
        )
    if provider == "gemini":
        values["GEMINI_MAX_RETRIES"] = "0"
        values["GEMINI_THINKING_LEVEL"] = settings.gemini_thinking_level
        values["SCIONE_CUSTOMER_GEMINI_OUTPUT_TOKENS"] = str(
            settings.scione_customer_gemini_output_tokens
        )
    if provider == "fireworks" and settings.fireworks_reasoning_effort is not None:
        values["FIREWORKS_REASONING_EFFORT"] = settings.fireworks_reasoning_effort
    return values


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--accounts-only", action="store_true",
        help="Prepare a separate account list without reading provider or Railway settings.",
    )
    parser.add_argument(
        "--lab-name", type=str.strip,
        help="With --accounts-only, create one empty lab with an administrator and a reviewer.",
    )
    args = parser.parse_args(argv)
    directory = PRIVATE / "self-hosted" if args.accounts_only else PRIVATE
    if args.lab_name is not None:
        if not args.accounts_only or not 1 <= len(args.lab_name) <= 300:
            parser.error("--lab-name requires --accounts-only and a name of 1 to 300 characters.")
        directory = PRIVATE / "organization"
    accounts_file = directory / "account-credentials.json"
    variables_file = PRIVATE / "railway-variables.json"
    try:
        accounts = deployment_accounts(accounts_file, lab_name=args.lab_name)
        if not args.accounts_only:
            write_private(variables_file, deployment_variables(Settings(), accounts))
    except (OSError, ValueError):
        print("Preparation stopped. Check the settings and any existing private account file.")
        return 1
    print(f"Private initial login details: {accounts_file}")
    if not args.accounts_only:
        print(f"Private Railway variables: {variables_file}")
    print("No services were created, no code was uploaded and no model was called.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
