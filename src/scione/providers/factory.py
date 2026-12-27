"""Construct configured model adapters for the customer-spec workflow."""

from __future__ import annotations

from scione.config import EXPLICIT_MODEL_PROVIDERS, ConfigurationError, Settings
from scione.providers.base import ModelProvider
from scione.providers.gemini import GeminiModelProvider
from scione.providers.groq import GroqModelProvider
from scione.providers.openai_compatible import ChatEndpoint, OpenAICompatibleModelProvider


def create_configured_provider(
    settings: Settings,
    *,
    provider_name: str | None = None,
    model_name: str | None = None,
) -> ModelProvider:
    """Build the selected adapter without coupling the extraction runner to a vendor."""

    selected_provider = (provider_name or settings.model_provider).strip().casefold()
    if not selected_provider:
        raise ConfigurationError("Select an approved MODEL_PROVIDER before running analysis.")
    if settings.model_provider == "compatible" and selected_provider != "compatible":
        raise ConfigurationError("Use the administrator's configured model service.")
    if selected_provider in EXPLICIT_MODEL_PROVIDERS:
        return OpenAICompatibleModelProvider(
            provider_name=selected_provider,
            api_key=settings.require_api_key(selected_provider),
            model_name=settings.require_model(selected_provider, model_name),
            endpoint=(
                ChatEndpoint.from_settings(settings) if selected_provider == "compatible" else None
            ),
            timeout_seconds=getattr(settings, f"{selected_provider}_timeout_seconds"),
            max_output_tokens=getattr(settings, f"{selected_provider}_max_output_tokens"),
            azure_endpoint=(
                settings.azure_openai_endpoint if selected_provider == "azure_openai" else None
            ),
        )
    max_retries = 0 if settings.scione_single_attempt_mode else None
    if selected_provider == "groq":
        return GroqModelProvider(
            api_key=settings.require_groq_api_key(),
            model_name=model_name or settings.groq_model,
            timeout_seconds=settings.groq_timeout_seconds,
            max_retries=(settings.groq_max_retries if max_retries is None else max_retries),
            max_completion_tokens=settings.groq_max_completion_tokens,
            reasoning_effort=settings.groq_reasoning_effort,
            temperature=settings.groq_temperature,
            strict_structured_output=settings.groq_strict_structured_output,
        )
    if selected_provider == "gemini":
        return GeminiModelProvider(
            api_key=settings.require_gemini_api_key(),
            model_name=model_name or settings.gemini_model,
            timeout_seconds=settings.gemini_timeout_seconds,
            max_retries=(settings.gemini_max_retries if max_retries is None else max_retries),
            max_output_tokens=settings.gemini_max_output_tokens,
            temperature=settings.gemini_temperature,
            thinking_level=settings.gemini_thinking_level,
        )
    if selected_provider in {"fireworks", "sail"}:
        return OpenAICompatibleModelProvider(
            provider_name=selected_provider,
            api_key=settings.require_api_key(selected_provider),
            model_name=model_name or getattr(settings, f"{selected_provider}_model"),
            timeout_seconds=getattr(settings, f"{selected_provider}_timeout_seconds"),
            max_output_tokens=getattr(settings, f"{selected_provider}_max_output_tokens"),
            temperature=getattr(settings, f"{selected_provider}_temperature"),
            **(
                {"reasoning_effort": settings.fireworks_reasoning_effort}
                if selected_provider == "fireworks"
                else {}
            ),
        )
    raise ConfigurationError(
        f"Unsupported provider={selected_provider!r}. "
        "Install an adapter and register it in create_configured_provider()."
    )
