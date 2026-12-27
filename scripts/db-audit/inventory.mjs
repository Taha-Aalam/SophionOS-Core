import { execFileSync } from "node:child_process";
import ts from "typescript";

// Inspect the committed revision, including multiline queries. Dynamic table
// names and projections stay symbolic so a reviewer can follow the caller.
const ref = process.argv[2] ?? "HEAD";
const git = (...args) =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
const paths = git("ls-tree", "-r", "--name-only", ref)
  .split("\n")
  .filter((path) => /\.[cm]?[jt]sx?$/.test(path) && !path.endsWith(".d.ts"));
const cells = (node) =>
  node
    ?.getText()
    .replace(/\s+/g, " ")
    .replace(/^["']|["']$/g, "") ?? "";
const lines = [
  "scope\tfile\tline\tfunction\tobject\toperation\tprojection\tchain",
];
const files = execFileSync("git", ["cat-file", "--batch"], {
  input: paths.map((p) => ref + ":" + p + "\n").join(""),
  maxBuffer: 64 * 1024 * 1024,
});
let offset = 0;
for (const path of paths) {
  const header = files.indexOf(10, offset);
  const size = Number(files.toString("utf8", offset, header).split(" ").at(-1));
  const text = files.toString("utf8", header + 1, header + 1 + size);
  offset = header + 2 + size;
  if (!/\.\s*(from|rpc|query)\s*\(/.test(text)) continue;
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  function walk(node, owner = "module") {
    if (ts.isFunctionLike(node))
      owner = node.name?.getText() ?? node.parent.name?.getText() ?? owner;
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression)
    ) {
      const method = node.expression.name.text;
      const receiver = cells(node.expression.expression);
      if (
        ["from", "rpc", "query"].includes(method) &&
        !["Array", "Buffer", "Uint8Array"].includes(receiver)
      ) {
        const chain = [];
        let curr = node;
        let projection = "";
        while (
          ts.isPropertyAccessExpression(curr.parent) &&
          ts.isCallExpression(curr.parent.parent)
        ) {
          const step = curr.parent.name.text;
          curr = curr.parent.parent;
          chain.push(step);
          if (step === "select") projection = cells(curr.arguments[0]) || "*";
        }
        const op =
          chain.find((s) =>
            ["upsert", "insert", "delete", "update"].includes(s),
          ) ?? (chain.includes("select") ? "select" : method);
        const scope = /\.test\.|__tests__|^tests\//.test(path)
          ? "test"
          : path.startsWith("scripts/")
            ? "ops"
            : receiver.includes(".storage")
              ? "storage"
              : "app";
        const line =
          source.getLineAndCharacterOfPosition(node.expression.name.getStart())
            .line + 1;
        lines.push(
          [
            scope,
            path,
            line,
            owner,
            cells(node.arguments[0]),
            op,
            projection || "-",
            chain.join(".") || "-",
          ].join("\t"),
        );
      }
    }
    ts.forEachChild(node, (child) => walk(child, owner));
  }
  walk(source);
}
console.log(lines.join("\n"));
