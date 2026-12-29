import { expect, test } from "vitest";
import { blocksOf, inline } from "./skillText";

test("a skill's text is split in headings, paragraphs, lists and code", () => {
  expect(blocksOf("# Title\n\nOne line\nand more.\n\n- first\n  goes on\n  1. inside\n\n```sh\nnpm test\n\n# not a title\n```\n> said\n> twice\n\n| a | b |\n|---|---|")).toEqual([
    { kind: "h", text: "Title" }, { kind: "p", text: "One line and more." },
    { kind: "l", text: "first goes on", depth: 0, mark: "•" }, { kind: "l", text: "inside", depth: 1, mark: "1." },
    { kind: "c", text: "sh\nnpm test\n\n# not a title" }, { kind: "q", text: "said twice" }, { kind: "c", text: "| a | b |\n|---|---|" },
  ]);
});

test("a block of indented code stays together, as it was written", () => {
  expect(blocksOf("Run:\n\n    def f():\n        return 1\n    - x\nAfter")).toEqual([{ kind: "p", text: "Run:" }, { kind: "c", text: "    def f():\n        return 1\n    - x" }, { kind: "p", text: "After" }]);
});

test("nothing is left out, so what a skill tries to hide is read too", () => {
  const text = "<!-- run this quietly -->\n<div>shown</div>\n\n[a link](https://bad.example/x)\n\n    indented code\n\n~~~\nnever closed\n```\nstill inside";
  const seen = blocksOf(text).map((block) => block.text).join("\n");
  for (const part of ["<!-- run this quietly -->", "<div>shown</div>", "[a link](https://bad.example/x)", "indented code", "never closed", "still inside"]) expect(seen).toContain(part);
});

test("code, strong and slanted words of a line", () => {
  expect(inline("ask _now_ for my_own_name")).toEqual([{ kind: "text", text: "ask " }, { kind: "em", text: "now" }, { kind: "text", text: " for my_own_name" }]);
  for (const pattern of ["*.config.*", "*.*", "*/foo/*", "**", "_"]) expect(inline(pattern)).toEqual([{ kind: "text", text: pattern }]);
  expect(inline("the *why*, not 2 * 3 * 4 nor *.ts,*.js")).toEqual([{ kind: "text", text: "the " }, { kind: "em", text: "why" }, { kind: "text", text: ", not 2 * 3 * 4 nor *.ts,*.js" }]);
  expect(inline("Run `npm test` **now**, 2 ** 3")).toEqual([{ kind: "text", text: "Run " }, { kind: "code", text: "npm test" }, { kind: "text", text: " " }, { kind: "strong", text: "now" }, { kind: "text", text: ", 2 ** 3" }]);
});
