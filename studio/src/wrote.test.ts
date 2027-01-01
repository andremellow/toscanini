import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Line, Wrote } from "./Wrote";
import styles from "./styles.css?raw";

const html = (text: string) => renderToStaticMarkup(createElement(Wrote, { text })).slice('<div class="wrote">'.length, -"</div>".length);
const line = (text: string) => renderToStaticMarkup(createElement(Line, { text }));
const level = (name: string) => `<b class="level">${name}</b> `;

describe("what an agent wrote", () => {
  it("shows bold, names, headings, paragraphs and where lines end", () => {
    expect(html("## How I **checked**\n**Where:** `a.ts:81` and\nmore.\n\nNext.")).toBe("<h4>How I <strong>checked</strong></h4><p><strong>Where:</strong> <code>a.ts:81</code> and\nmore.</p><p>Next.</p>");
    expect(line("**the `docs/**` folder** and ``a ` b``")).toBe("<strong>the </strong><strong><code>docs/**</code></strong><strong> folder</strong> and <code>a ` b</code>");
    expect(html("one\r\ntwo")).toBe("<p>one\ntwo</p>");
  });
  it("shows lists with their levels, their own numbers and the lines under an item", () => {
    expect(html("- a\n  - b\n    goes on\n- c")).toBe("<ul><li><p>a</p><ul><li><p>b\ngoes on</p></li></ul></li><li><p>c</p></li></ul>");
    expect(html("3. a\n\n   more\n4) b\n- c\nAfter")).toBe('<ol><li value="3"><p>a</p><p>more</p></li><li value="4"><p>b</p></li></ol><ul><li><p>c</p></li></ul><p>After</p>');
    expect(html("**Changed**\n  - a\n- b")).toBe("<p><strong>Changed</strong></p><ul><li><p>a</p></li></ul><ul><li><p>b</p></li></ul>");
  });
  it("keeps code and tables as they were, also when the code never ends", () => {
    expect(html("```sh\n# not a title\n  - no list\n```\nafter")).toBe("<pre>sh\n# not a title\n  - no list</pre><p>after</p>");
    expect(html("- see\n  ```\n  a\n    b\n  ```\n- c")).toBe("<ul><li><p>see</p><pre>a\n  b</pre></li><li><p>c</p></li></ul>");
    expect(html("- ```\n  a\n  ```")).toBe("<ul><li><pre>a</pre></li></ul>");
    expect(html("~~~\n**a**\n```…")).toBe("<pre>**a**\n```…</pre>");
    expect(html("| a | b |\n|---|---|\n\n| c |")).toBe("<pre>| a | b |\n|---|---|</pre><pre>| c |</pre>");
  });
  it("leaves what is not clearly Markdown as it was written", () => {
    for (const text of ["With **/*.tsx, [code] or src/** and docs/**, a*b*c", "my_own_name and __dirname, _so_", "2 ** 3 ** 4", "run --flag -x", "**a bold that never clo…", "a `name that never clo…", "Version 2. And 1. in the middle", "#12 is open", "-5 degrees", "[code] [code left out] [secret]", "[words](javascript:alert(1)) ![x](https://a.example/x.png)", "[words](https://a.example)", "12345. no list", "***", "---"]) expect(html(text), text).toBe(`<p>${text}</p>`);
    expect(html('<img src=x onerror="a()"> & <b>')).toBe("<p>&lt;img src=x onerror=&quot;a()&quot;&gt; &amp; &lt;b&gt;</p>");
    expect(html("")).toBe(""); expect(html(" \n\n")).toBe("");
  });
  it("shows the level of a problem apart, at the start of what was written", () => {
    for (const text of ["[P1] Title", "[P1]: Title", "P1: Title", "P1 Title", "P1, Title"]) expect(html(text), text).toBe(`<p>${level("P1")}Title</p>`);
    for (const text of ["**[P2] Title**", "**P2: Title**", "**P2** **Title**", "**[P2]** **Title**", "**[P2]:** **Title**", "**P2:** **Title**"]) expect(html(text), text).toBe(`<p>${level("P2")}<strong>Title</strong></p>`);
    expect(html("### [P1] Title\n- [P2] a\n1. **P3** b")).toBe(`<h4>${level("P1")}Title</h4><ul><li><p>${level("P2")}a</p></li></ul><ol><li value="1"><p>${level("P3")}b</p></li></ol>`);
    expect(html("• [P1] a\n• b")).toBe(`<ul><li><p>${level("P1")}a</p></li><li><p>b</p></li></ul>`);
    // The line above it is of another problem.
    expect(html("Two things.\n[P1] a\nit fails\n[P2] b")).toBe(`<p>Two things.</p><p>${level("P1")}a\nit fails</p><p>${level("P2")}b</p>`);
    // The end of a title can be cut.
    expect(html("**[P1] A tit…")).toBe(`<p>${level("P1")}**A tit…</p>`);
  });
  it("gives each problem its line when several are in a row", () => {
    const three = `<p>${level("P1")}Secrets go: DB_PASSWORD.</p><p>${level("P2")}Calls pass.</p><p>${level("P3")}One link.</p>`;
    expect(html("[P1] Secrets go: DB_PASSWORD. [P2] Calls pass. [P3] One link.")).toBe(three); expect(html("P1: Secrets go: DB_PASSWORD. P2: Calls pass. P3 One link.")).toBe(three);
    expect(html("Tests missing. P1 a.ts:3 x; P2 b.ts")).toBe(`<p>Tests missing.</p><p>${level("P1")}a.ts:3 x;</p><p>${level("P2")}b.ts</p>`);
    expect(html("- [P2] a. **[P3] b** c")).toBe(`<ul><li><p>${level("P2")}a.</p><p>${level("P3")}<strong>b</strong> c</p></li></ul>`);
    expect(html("Tests: [P1] a. [P2] b")).toBe(`<p>Tests:</p><p>${level("P1")}a.</p><p>${level("P2")}b</p>`);
    // One bold around them is a bold in each.
    expect(html("**[P1] a. [P2] `b`. [P3] c.** d")).toBe(`<p>${level("P1")}<strong>a.</strong></p><p>${level("P2")}<strong><code>b</code></strong><strong>.</strong></p><p>${level("P3")}<strong>c.</strong> d</p>`);
    expect(html("**Two: [P1] a. [P2] b**")).toBe(`<p><strong>Two:</strong></p><p>${level("P1")}<strong>a.</strong></p><p>${level("P2")}<strong>b</strong></p>`);
    expect(html("[P1] 2 ** 3. [P2] b")).toBe(`<p>${level("P1")}2 ** 3.</p><p>${level("P2")}b</p>`);
  });
  it("keeps a level that is only talked about in its sentence", () => {
    for (const text of ["No [P1] found.", "Round 1's [P1] is fixed", "See [P1] and then [P2] in the list", "P1 solved in Studio.", "[P1] is fixed", "P1 and P2 are covered", "P1, P2 or P3", "P1/P2 tests pass", "All good. P1 and P2 are covered", "Fixed. [P1] is closed. [P2] is too.", "Solved. P3 a.ts is slow", "MP3 P4x P12: a", "[P1]** odd", "[P1](https://a.example) x", "It says `so. [P1] a. [P2] b`"]) expect(html(text), text).not.toContain("level");
  });
  it("keeps its own lists and headings in every card that shows it", () => {
    const names = styles.replace(/\/\*[^]*?\*\//g, "").split(/[{}]/).flatMap((part) => part.split(/,(?![^(]*\))/)).map((one) => one.trim());
    const inCards = names.filter((one) => /^\.(through|said)\b.*\b(p|h4|ul|ol|li|pre)\)?$/.test(one));
    expect(inCards).toContain(".through section > ul");
    // Each step goes to a child, so none reaches inside what an agent wrote.
    expect(inCards.filter((one) => !/^\.(through section|said details)( > \w+)+$/.test(one))).toEqual([]);
  });
  it("loses no word, and is quick with a very long text", () => {
    const text = "**[P2] One** - a\n\n- b. [P3] c\n  1. `d` e. P1 f\n### g\n| h |\n";
    const words = (value: string) => value.match(/[\p{L}\p{N}]+/gu)!.join(" ");
    expect(words(html(text).replace(/<li value="(\d+)">/g, "$1 ").replace(/<[^>]+>/g, " "))).toBe(words(text));
    for (const part of ["`", "**a ", "`` ` ", " ", "[P1] a. ", "**[P1] a. b** ", "- a\n", "```\n", "| ", ") ", '"" ', text]) { const long = part.repeat(320_000 / part.length), from = performance.now(); html(long); expect(performance.now() - from, part).toBeLessThan(8000); }
    // Steps to the right without end do not go deeper and deeper on the page.
    expect(html(Array.from({ length: 500 }, (_, at) => `${" ".repeat(at * 2)}- a`).join("\n")).match(/<ul>/g)).toHaveLength(6);
  }, 60_000);
});
