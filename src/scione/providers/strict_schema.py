"""Portable Structured Outputs grammar for Chat Completions endpoints."""

from typing import Any

from scione.providers.base import StructuredGenerationRequest


def _shape(node: dict[str, Any]) -> dict[str, Any]:
    """Retain the common type, reference, object and enum subset.

    Field limits and cross-field conditions stay in the full prompt schema and
    in the existing local validators. Never mutate the stored request schema.
    """
    if "$ref" in node:
        return {"$ref": node["$ref"]}
    result = {key: node[key] for key in ("type", "enum") if key in node}
    if "const" in node:
        result["enum"] = [node["const"]]
    if "anyOf" in node:
        result["anyOf"] = [_shape(item) for item in node["anyOf"]]
    if node.get("type") == "array":
        result["items"] = _shape(node["items"])
    if node.get("type") == "object":
        if "properties" not in node:
            raise ValueError("Structured output needs named fields.")
        props = {name: _shape(value) for name, value in node["properties"].items()}
        result.update(properties=props, required=list(props), additionalProperties=False)
    if "$defs" in node:
        result["$defs"] = {name: _shape(value) for name, value in node["$defs"].items()}
    if not result:
        raise ValueError("Unsupported response field.")
    return result


def strict_response_schema(request: StructuredGenerationRequest) -> dict[str, Any]:
    """Use one definition per record instead of repeating it per business rule.

    The expanded compact and comparison schemas exceed the Azure property
    limit. Derive structure from the same models used to parse the result.
    Import them lazily to keep provider registration independent of the runners.
    """
    schema = request.json_schema
    if request.schema_name == "customer_requirements_compact_v0_1":
        from scione.specifications.models import CompactCustomerExtraction

        schema = CompactCustomerExtraction.model_json_schema()
        numeric = schema["$defs"]["CompactAtomicClaim"]["properties"]["values"]
        numeric["items"] = {"type": "number"}
    elif request.schema_name == "semantic_matching_v0_1":
        from scione.matching.models import SemanticMatchingOutput

        schema = SemanticMatchingOutput.model_json_schema()
    return _shape(schema)
