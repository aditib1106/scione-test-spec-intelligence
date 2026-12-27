"""Offline contract checks using synthetic content and isolated provider keys."""

import json
import runpy
from pathlib import Path

import httpx
import pytest
from jsonschema import Draft202012Validator
from test_inventory_guided_extraction import document, extraction, inventory

from scione.cli import main
from scione.config import ConfigurationError, Settings
from scione.providers import (
    OpenAICompatibleModelProvider,
    ProviderError,
    StructuredGenerationRequest,
)
from scione.providers.factory import create_configured_provider
from scione.specifications.extraction import CustomerRequirementRunner

PREPARE = runpy.run_path(str(Path(__file__).parents[2] / "scripts/prepare_deployment.py"))
AZURE = "https://example-resource.openai.azure.com"
NAMES = ["openai", "azure_openai"]


def configuration(name, **changes):
    return Settings(
        _env_file=None, **{
            "model_provider": name, "azure_openai_api_key": "fixture-azure",
            "azure_openai_endpoint": AZURE, "azure_openai_deployment": "deployment-blue",
            "openai_api_key": "fixture-openai", "openai_model": "model-a",
            "sail_api_key": "unrelated-secret", **changes,
        }
    )


def response(body, content):
    schema = body["response_format"]["json_schema"]
    assert schema["strict"] is True
    shape = schema["schema"]
    Draft202012Validator.check_schema(shape)
    Draft202012Validator(shape).validate(content)
    assert len(shape["properties"]) + sum(
        len(d.get("properties", {})) for d in shape.get("$defs", {}).values()
    ) <= 100
    return httpx.Response(200, json={
        "id": "synthetic", "model": "resolved-model",
        "choices": [{"message": {"content": json.dumps(content)}, "finish_reason": "stop"}],
        "usage": {"prompt_tokens": 42, "completion_tokens": 12, "total_tokens": 54},
    })


@pytest.mark.parametrize("name", NAMES)
def test_inventory_and_extraction_use_only_selected_service(name, monkeypatch):
    settings = configuration(name)
    config = PREPARE["deployment_variables"](settings, [])
    assert "unrelated-secret" not in str(config)
    calls = []
    expected = (
        ("https://api.openai.com/v1/chat/completions", "model-a", "Authorization",
         "Bearer fixture-openai")
        if name == "openai"
        else (AZURE + "/openai/v1/chat/completions", "deployment-blue", "api-key", "fixture-azure")
    )

    async def post(self, arguments):
        body = arguments["json"]
        assert arguments["url"] == expected[0] and body["model"] == expected[1]
        assert arguments["headers"] == {expected[2]: expected[3]}
        assert not arguments["follow_redirects"] and not body["store"]
        assert not ({"max_tokens", "reasoning_effort", "metadata", "temperature"} & body.keys())
        assert body["max_completion_tokens"] == 12288
        calls.append(body)
        data = inventory() if len(calls) == 1 else {**extraction(), "document_notices": []}
        return response(body, data)

    monkeypatch.setattr(OpenAICompatibleModelProvider, "_post_with_deadline", post)
    assert config["MODEL_PROVIDER"] == name
    assert sum(k.endswith("_API_KEY") for k in config) == 1
    if name == "azure_openai":
        assert config["AZURE_OPENAI_DEPLOYMENT"] == "deployment-blue"
        assert config["AZURE_OPENAI_ENDPOINT"] == AZURE
    provider = create_configured_provider(settings)
    run = CustomerRequirementRunner(provider).run(document(), strategy="inventory_compact_document")
    assert len(calls) == 2 and run.provider == name
    assert run.extraction.requirements[0].original_test_name == "Adhesion"
    assert "fixture-azure" not in run.model_dump_json()
    assert "fixture-openai" not in run.model_dump_json()


@pytest.mark.parametrize("endpoint", [
    "", "http://test.openai.azure.com", AZURE + ".example.org", AZURE + "/chat/completions",
    AZURE + "?query=1", AZURE + "@example.org", "https://name@test.openai.azure.com",
    "https://test.openai.azure.com:444", "https://test.invalid",
])
def test_bad_resource_stops_before_request_without_fallback(endpoint):
    config = configuration("azure_openai", azure_openai_endpoint=endpoint)
    assert not config.provider_configured("azure_openai")
    with pytest.raises(ConfigurationError, match="AZURE_OPENAI_ENDPOINT"):
        create_configured_provider(config)


def test_azure_cache_identity_follows_resource_and_canonicalizes_base_path():
    def profile(endpoint):
        config = configuration("azure_openai", azure_openai_endpoint=endpoint)
        return create_configured_provider(config).generation_settings

    assert profile(AZURE) == profile(AZURE + "/openai/v1/")
    assert profile(AZURE) != profile("https://another.services.ai.azure.com")


def test_organization_credentials_and_model_must_be_explicit():
    with pytest.raises(ConfigurationError, match="MODEL_PROVIDER"):
        create_configured_provider(configuration(""))
    with pytest.raises(ConfigurationError, match="OPENAI_API_KEY"):
        create_configured_provider(configuration("openai", openai_api_key=None))
    with pytest.raises(ConfigurationError, match="AZURE_OPENAI_DEPLOYMENT"):
        create_configured_provider(configuration("azure_openai", azure_openai_deployment=""))


def test_deployment_environment_and_operator_probe(monkeypatch, tmp_path, capsys):
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("MODEL_PROVIDER", "Azure_OpenAI")
    monkeypatch.setenv("AZURE_OPENAI_ENDPOINT", AZURE)
    monkeypatch.setenv("AZURE_OPENAI_DEPLOYMENT", "production-a")
    monkeypatch.setenv("AZURE_OPENAI_API_KEY", "fixture-key")
    calls = []

    async def post(self, arguments):
        calls.append(arguments)
        assert arguments["json"]["model"] == "production-a"
        return response(arguments["json"], {"count": 3})

    monkeypatch.setattr(OpenAICompatibleModelProvider, "_post_with_deadline", post)
    assert main(["check-provider"]) == 0 and not calls
    assert main(["check-provider", "--live"]) == 0 and len(calls) == 1
    assert "fixture-key" not in capsys.readouterr().out


@pytest.mark.parametrize("name", NAMES)
def test_provider_redirect_is_never_followed_and_failure_is_redacted(name, monkeypatch):
    provider = create_configured_provider(configuration(name))
    calls = []

    def transport(req):
        calls.append(req.url)
        return httpx.Response(307, headers={"location": "https://example.org/"}, text="private")

    with httpx.Client(transport=httpx.MockTransport(transport), follow_redirects=True) as client:
        monkeypatch.setattr(provider, "_client", client)
        with pytest.raises(ProviderError) as exc:
            provider.generate_structured(StructuredGenerationRequest(
                system_prompt="Test", user_prompt="test", schema_name="probe",
                json_schema={"type": "object", "properties": {"a": {"type": "string"}}},
            ))
    assert len(calls) == 1
    assert "private" not in str(exc.value) and "fixture-" not in str(exc.value)
