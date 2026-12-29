import { Face } from "./Face";

/** The same faces and colors as the list on toscanini.dev: they say what a skill helps with. */
const LOOKS: Record<string, [face: string, color: string]> = {
  planning: ["calm", "#CFE0FF"], architecture: ["peak", "#C9EBDB"], design: ["path", "#FBD3DE"], build: ["prompt", "#E4E4EA"], review: ["glasses", "#E1D7FB"], testing: ["code", "#DBECC4"], debugging: ["lens", "#D7DEEC"],
  security: ["target", "#FFD8CA"], performance: ["path", "#C8E9F1"], database: ["peak", "#D7DEEC"], docs: ["calm", "#E4E4EA"], deploy: ["prompt", "#C8E9F1"],
};
export const lookOf = (topic = "") => { const [face, color] = LOOKS[topic] ?? ["plain", "#ECECF0"]; return { face, color }; };
export const SkillFace = ({ topic, size }: { topic?: string; size: number }) => <Face {...lookOf(topic)} ink="#1A1A1A" size={size} />;
export const Star = () => <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 1L10.1 5.6L15 6.2L11.4 9.6L12.3 14.5L8 12.1L3.7 14.5L4.6 9.6L1 6.2L5.9 5.6Z" /></svg>;
