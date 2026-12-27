"""Contract tests for organization-managed chat services. No external model requests."""

import json

import httpx
import pytest
from test_inventory_guided_extraction import document, extraction, inventory
from test_openai_compatible_provider import request
from test_organization_providers import PREPARE, configuration, response

from scione.config import ConfigurationError
from scione.providers import OpenAICompatibleModelProvider, ProviderError
from scione.providers.check import check_provider
from scione.providers.factory import create_configured_provider
from scione.specifications.extraction import CustomerRequirementRunner


def profile(**updates):
    return configuration(
        "compatible",
        **{
            "compatible_base_url": "http://127.0.0.1:11434/v1/",
            "compatible_model": "internal/team-model:stable",
            "compatible_auth": "none",
            "compatible_api_key": None,
            "compatible_output_mode": "json_schema",
            "compatible_token_field": "max_tokens",
            "compatible_allow_docker_http": False,
            "compatible_ca_file": "",
            **updates,
        },
    )


@pytest.mark.parametrize("mode", ["json_schema", "json_object", "prompt"])
def test_local_inventory_and_extraction_use_only_the_self_hosted_service(mode, monkeypatch):
    settings = profile(compatible_output_mode=mode)
    config = PREPARE["deployment_variables"](settings, [])
    assert config["COMPATIBLE_AUTH"] == "none" and config["COMPATIBLE_OUTPUT_MODE"] == mode
    assert not any(k.endswith("_API_KEY") for k in config)
    calls = []

    async def post(self, arguments):
        assert arguments["url"] == "http://127.0.0.1:11434/v1/chat/completions"
        assert arguments["headers"] == {} and not arguments["follow_redirects"]
        body = arguments["json"]
        assert body["model"] == settings.compatible_model and body["max_tokens"] == 12288
        assert not body["stream"] and "<JSON_SCHEMA>" in body["messages"][0]["content"]
        assert (
            not {"max_completion_tokens", "store", "temperature", "reasoning_effort"} & body.keys()
        )
        calls.append(body)
        data = inventory() if len(calls) == 1 else {**extraction(), "document_notices": []}
        if mode == "json_schema":
            return response(body, data)
        if mode == "json_object":
            assert body["response_format"] == {"type": "json_object"}
        else:
            assert "response_format" not in body
        return httpx.Response(
            200,
            json={"choices": [{"message": {"content": json.dumps(data)}, "finish_reason": "stop"}]},
        )

    monkeypatch.setattr(OpenAICompatibleModelProvider, "_post_with_deadline", post)
    provider = create_configured_provider(settings)
    run = CustomerRequirementRunner(provider).run(document(), strategy="inventory_compact_document")
    assert len(calls) == 2 and run.provider == "compatible"
    assert run.extraction.requirements[0].original_test_name == "Adhesion"
    assert "127.0.0.1" not in run.model_dump_json()


@pytest.mark.parametrize(
    "auth,header",
    [
        ("bearer", {"Authorization": "Bearer example-key"}),
        ("api-key", {"api-key": "example-key"}),
        ("x-api-key", {"x-api-key": "example-key"}),
    ],
)
def test_gateway_uses_dedicated_key_and_does_not_follow_redirects(auth, header, monkeypatch):
    settings = profile(
        compatible_auth=auth,
        compatible_api_key="example-key",
        compatible_base_url="https://gateway.example.org/group/v1",
    )
    adapter = create_configured_provider(settings)
    config = PREPARE["deployment_variables"](settings, [])
    assert [k for k in config if k.endswith("_API_KEY")] == ["COMPATIBLE_API_KEY"]
    calls = []

    async def post(self, arguments):
        calls.append(arguments)
        assert arguments["headers"] == header
        assert arguments["url"] == "https://gateway.example.org/group/v1/chat/completions"
        assert not arguments["follow_redirects"]
        return httpx.Response(
            307,
            headers={"Location": "https://elsewhere.example.org/"},
            json={"error": {"failed_generation": "example-key"}},
        )

    monkeypatch.setattr(OpenAICompatibleModelProvider, "_post_with_deadline", post)
    with pytest.raises(ProviderError) as error:
        adapter.generate_structured(request())
    assert len(calls) == 1 and error.value.http_status == 307 and error.value.raw_text is None
    assert "example-key" not in str(error.value) + str(adapter.generation_settings)


@pytest.mark.parametrize(
    "url",
    [
        "",
        "http://remote.example.org/v1",
        "https://token@service/v1",
        "https://service/?secret",
        "https://service/#secret",
        "https://service:0",
        "https://service:65536",
        "file://server/models",
        "http://[::1]other/v1",
        "http://127.0.0.1.evil.example.org/v1",
        "http://inference:8000/v1",
        "https://service/../v1",
        "https://service/v1/chat/completions",
        "https://service/%3Fkey",
    ],
)
def test_invalid_address_never_falls_back_to_another_configured_service(url):
    settings = profile(compatible_base_url=url)
    assert not settings.provider_configured("compatible")
    with pytest.raises(ConfigurationError):
        create_configured_provider(settings)
    with pytest.raises(ConfigurationError):
        create_configured_provider(settings, provider_name="openai")


@pytest.mark.parametrize(
    "updates",
    [
        {"compatible_auth": "bearer"},
        {"compatible_api_key": "unexpected-key"},
        {"compatible_model": ""},
        {"compatible_model": "m" * 201},
        {"compatible_ca_file": "/no/such/bundle"},
        {
            "compatible_base_url": "https://gateway.example.org",
            "compatible_ca_file": "/no/such/bundle",
        },
        {"compatible_base_url": "http://host.docker.internal:8080/v1"},
        {
            "compatible_base_url": "http://internal.example.org",
            "compatible_allow_docker_http": True,
        },
    ],
)
def test_misconfiguration_fails_before_inference(updates):
    with pytest.raises(ConfigurationError):
        create_configured_provider(profile(**updates))


def test_endpoint_identity_and_operator_pinning():
    settings = profile()
    with pytest.raises(ConfigurationError):
        create_configured_provider(settings, model_name="user-supplied")
    with pytest.raises(ConfigurationError):
        create_configured_provider(settings, provider_name="sail")

    def identity(**updates):
        return create_configured_provider(profile(**updates)).generation_settings

    assert identity() == identity(compatible_base_url="http://127.0.0.1:11434/v1")
    assert identity() != identity(compatible_base_url="http://[::1]:11434/v1")
    assert identity() != identity(compatible_output_mode="prompt")
    assert identity() != identity(compatible_token_field="max_completion_tokens")
    for host in ("host.docker.internal", "inference"):
        assert identity() != identity(
            compatible_base_url=f"http://{host}:8080/v1", compatible_allow_docker_http=True
        )


def test_preflight_is_offline_and_checks_custom_ca(monkeypatch, capsys):
    monkeypatch.setattr("scione.providers.check.Settings", lambda: profile())

    async def forbidden(*_):
        pytest.fail("Offline preflight must not contact a model service")

    monkeypatch.setattr(OpenAICompatibleModelProvider, "_post_with_deadline", forbidden)
    assert check_provider(live=False) == 0
    monkeypatch.setattr(
        "scione.providers.check.Settings",
        lambda: profile(
            compatible_base_url="https://gateway.example.org",
            compatible_ca_file="/private/missing.pem",
        ),
    )
    assert check_provider(live=False) == 1
    output = capsys.readouterr().out
    assert "COMPATIBLE_CA_FILE" in output and "missing.pem" not in output
