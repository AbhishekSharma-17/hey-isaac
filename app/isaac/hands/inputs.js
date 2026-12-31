// Checks what a model wrote into `input` against the action's own list. Only
// the few words of JSON Schema that the actions use.
const { fault } = require("./faults");

const isType = {
  string: (v) => typeof v === "string",
  number: Number.isFinite,
  boolean: (v) => typeof v === "boolean",
  array: Array.isArray,
};

function fits(schema, value) {
  if (!isType[schema.type](value)) return false;
  if (schema.enum && !schema.enum.includes(value)) return false;
  if (schema.minLength && !value.trim()) return false;
  if (value < schema.minimum || value > schema.maximum) return false;
  if (schema.minItems && value.length < schema.minItems) return false;
  return !schema.items || value.every((v) => fits(schema.items, v));
}

function checkInput({ input: fields = {}, required = [] }, given) {
  // Models write “file 1” as 1 now and then.
  const input = Object.fromEntries(
    Object.entries(given ?? {}).map(([key, value]) => [
      key,
      Number.isFinite(value) && fields[key]?.type === "string"
        ? String(value)
        : value,
    ]),
  );
  for (const key of required)
    if (input[key] == null) throw fault("failed", `input.${key} is missing.`);
  for (const [key, value] of Object.entries(input))
    if (!Object.hasOwn(fields, key) || !fits(fields[key], value))
      throw fault("failed", `input.${key} doesn’t fit this action.`);
  return input;
}

module.exports = { checkInput };
