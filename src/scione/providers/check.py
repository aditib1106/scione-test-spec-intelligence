"""Operator checks that never read the document library or print provider data."""

import os

from scione.config import PROVIDERS, ConfigurationError, Settings
from scione.deployment import prepare_host_environment
from scione.providers.base import ProviderError, StructuredGenerationRequest
from scione.providers.factory import create_configured_provider


def check_provider(*, live: bool) -> int:
    try:
        if os.environ.get("RAILWAY_SERVICE_ID") or (
            os.environ.get("SCIONE_ENVIRONMENT") == "production"
        ):
            prepare_host_environment()
        settings = Settings()
        name = settings.model_provider
        if name not in PROVIDERS:
            raise ConfigurationError("Set MODEL_PROVIDER to a supported provider.")
        settings.require_api_key(name)
        settings.require_model(name)
        if name == "compatible":
            # Also validate a custom TLS trust bundle, with no outbound connection.
            create_configured_provider(settings)
    except ConfigurationError as error:
        print(f"Configuration error. {error}")
        return 1
    except ValueError:
        print("Configuration error. Check the server settings and value types.")
        return 1
    if not live:
        print(f"{name} settings present. No request sent. Model access remains unverified.")
        return 0
    probe = StructuredGenerationRequest(
        system_prompt="Return the requested sample count as a JSON object with one field, count.",
        user_prompt="A fictional lab received three samples. How many samples did it receive?",
        schema_name="connection_check",
        json_schema={
            "type": "object",
            "properties": {"count": {"type": "integer"}},
            "required": ["count"],
            "additionalProperties": False,
        },
    )
    try:
        provider = create_configured_provider(
            settings.model_copy(update={"scione_single_attempt_mode": True})
        )
        result = provider.generate_structured(probe)
    except ProviderError as error:
        status = f"HTTP {error.http_status}" if error.http_status else "provider error"
        print(f"{name} check failed ({status}). Check credentials, endpoint and model access.")
        return 1
    except (ConfigurationError, ValueError):
        print("Model configuration or structured response was invalid.")
        return 1
    if result.parsed != {"count": 3} or type(result.parsed["count"]) is not int:
        print(f"{name} returned an unexpected result for the synthetic check.")
        return 1
    print(f"{name} returned the expected synthetic result. Verify a sample PDF next.")
    return 0
