import { siAndroid, siAngular, siApple, siDjango, siDotnet, siElixir, siFlutter, siGo, siKotlin, siLaravel, siNextdotjs, siNodedotjs, siOpenjdk, siPhp, siPython, siReact, siRuby, siRubyonrails, siRust, siSvelte, siSwift, siVuedotjs } from "simple-icons";

/** Logos of technologies, by the same ids as TECHNOLOGIES plus two platforms. Paths on a 24 by 24 grid. */
const icon = (label: string, { path, hex }: { path: string; hex: string }) => ({ label, path, color: `#${hex}` });
export const LOGOS: Record<string, { label: string; path: string; color: string }> = {
  apple: icon("Apple", siApple), android: icon("Android", siAndroid), swift: icon("Swift", siSwift), kotlin: icon("Kotlin", siKotlin), flutter: icon("Flutter", siFlutter),
  laravel: icon("Laravel", siLaravel), php: icon("PHP", siPhp), react: icon("React", siReact), nextjs: icon("Next.js", siNextdotjs), vue: icon("Vue", siVuedotjs), svelte: icon("Svelte", siSvelte), node: icon("Node", siNodedotjs),
  python: icon("Python", siPython), django: icon("Django", siDjango), ruby: icon("Ruby", siRuby), rails: icon("Rails", siRubyonrails), java: icon("Java", siOpenjdk), go: icon("Go", siGo), rust: icon("Rust", siRust),
  angular: icon("Angular", siAngular), dotnet: icon(".NET", siDotnet), elixir: icon("Elixir", siElixir),
};
