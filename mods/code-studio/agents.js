import { basename } from "./paths.js";

export const AGENT_ACTIONS = ["Explain", "Review", "Refactor"];

export function agentTask(doc, selection, action) {
  if (!AGENT_ACTIONS.includes(action)) throw new Error("Unknown code action");
  const text = selection && selection.start !== selection.end ? doc.text.slice(selection.start, selection.end) : doc.text;
  if (text.length > 24000) throw new Error("Select at most 24,000 characters to send to an agent");
  const scope = selection && selection.start !== selection.end ? "selected code" : "current file";
  return `${action} the ${scope} from ${doc.path}.\nThe following is an editor snapshot; it may contain unsaved edits.\nCheck the current disk content before making changes. Do not discard other agents' work.\n\n${text}`;
}

export function agentTab(doc, program, task, space) {
  if (doc.on) throw new Error("Agent dispatch for remote documents is not available");
  if (!program?.installed || !Array.isArray(program.run) || !program.run.length) throw new Error("Choose an installed agent first");
  if (!task.trim()) throw new Error("The agent task is empty");
  return { space, folder: doc.root, argv: program.run, task, name: `Code: ${basename(doc.path)}`, focus: true };
}
