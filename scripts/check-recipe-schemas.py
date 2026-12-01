"""Check generated recipe and source documents against the published Draft 2020-12 schemas."""
import json
import sys
from pathlib import Path

from jsonschema import Draft202012Validator

root = Path(__file__).resolve().parents[1]
validators = {}
for file in root.glob("*schema.json"):
    schema = json.loads(file.read_text(encoding="utf-8"))
    if schema["$schema"] != "https://json-schema.org/draft/2020-12/schema":
        raise ValueError(f"Unknown schema dialect in {file.name}")
    Draft202012Validator.check_schema(schema)
    kind = "recipe" if file.name == "schema.json" else file.name.removesuffix(".schema.json")
    validators[kind] = Draft202012Validator(schema)

results = []
documents = json.load(sys.stdin)
for kind, document in documents:
    error = next(validators[kind].iter_errors(document), None)
    results.append(None if error is None else f"{error.json_path}: {error.message[:240]}")
json.dump({"formats": sorted(validators), "results": results}, sys.stdout)
