// How the actions are described to a model, and how its answer is read.
const { effects } = require("../hands/cost");
const { appNames } = require("../hands/names");
const {
  InvalidEffect,
  actions,
  maxSteps,
  referenceStep,
  validate,
} = require("../hands/actions");

// An AI that never finishes would click and cost money forever. Each request
// gets this many rounds. Then the person decides if it should go on.
const maxRounds = 20;
const longPause =
  "Paused · This is taking a while. Check the screen, then carry on if it’s going well.";

const number = { type: "number", minimum: 0, maximum: 1000 };
const tool = {
  type: "function",
  name: "desktop",
  description: `Perform 1–${maxSteps} ordered actions per call, including waits. All positions and dimensions use 0 to 1000 on each axis. For copy_region give x, y, w and h of the requested image. To copy text, use the app's Copy command. Inspect the new screen before the next batch.`,
  parameters: {
    type: "object",
    required: ["steps"],
    properties: {
      steps: {
        type: "array",
        minItems: 1,
        maxItems: maxSteps,
        items: {
          type: "object",
          required: ["action", "effect"],
          properties: {
            action: { type: "string", enum: actions },
            x: number,
            y: number,
            w: number,
            h: number,
            text: {
              type: "string",
              description:
                "Literal typing, label, shortcut or app name: " +
                appNames.join(", "),
            },
            dy: {
              type: "integer",
              minimum: -3000,
              maximum: 3000,
              description:
                "Scroll by an integer from -3000 to 3000. Positive scrolls down. In a small list, use less than its height so nothing is skipped.",
            },
            seconds: {
              type: "number",
              description: "Recording length, 1–15 seconds",
            },
            effect: {
              type: "string",
              enum: effects,
              // Small models picked “pay” for a pause button and “agree” for a
              // tab until none came first, with examples of its own. Larger ones
              // then missed a “Yes, continue” until they were told to go by the
              // request. Measure both before changing this.
              description:
                "What this step itself causes. Go by what the user asked for and what the screen says, not only by the name of the button. none: nothing from this list, such as opening, playing, choosing or typing. pay: spends money, such as buying, booking, ordering or subscribing. delete: removes anything. send: sends, posts, publishes or shares. move: moves or renames files. run: runs a command or a script. agree: accepts terms, installs something or gives access. Isaac asks the person first, except for none.",
            },
          },
        },
      },
    },
  },
};

// Each call needs its own picture. If several come at once, the first one runs,
// and the AI hears this about the others.
const oneAtATime =
  "Not sent. Send one call at a time and inspect the new screen before the next one.";

// Only a client with the person's permission and a one-use observation can
// resolve a reference. Raw references must never reach the input executor.
const supportsReferences = (client) =>
  client?.controlRefs === true &&
  typeof client.observe === "function" &&
  typeof client.bind === "function";
function modelSteps(steps, client, binding) {
  if (!referenceStep(steps)) return validateModel(steps);
  if (!supportsReferences(client) || typeof binding !== "function")
    throw Error("Unsupported action");
  return steps;
}
function modelTool(client, zoomInstructions = "") {
  const refs = supportsReferences(client);
  if (!refs && !zoomInstructions) return tool;
  const { steps } = tool.parameters.properties;
  const { action } = steps.items.properties;
  const properties = {
    ...steps.items.properties,
    action: { ...action, enum: [...action.enum] },
  };
  if (zoomInstructions) properties.action.enum.push("zoom");
  if (refs) {
    properties.action.enum.push("click_control");
    properties.ref = {
      type: "string",
      description:
        "Only for click_control. Copy the exact ref from the latest full view. Use that step alone with effect and no coordinates.",
    };
  }
  return {
    ...tool,
    description: tool.description + zoomInstructions,
    parameters: {
      ...tool.parameters,
      properties: {
        steps: { ...steps, items: { ...steps.items, properties } },
      },
    },
  };
}
// Only model tool calls must declare an effect. Isaac's own commands
// are checked locally without a model supplying their consequences.
function validateModel(steps) {
  validate(steps);
  if (steps.some((step) => !effects.includes(step.effect)))
    throw new InvalidEffect("The model sent an invalid response.");
  return steps;
}

module.exports = {
  tool,
  maxRounds,
  longPause,
  oneAtATime,
  supportsReferences,
  modelSteps,
  modelTool,
  validateModel,
};
