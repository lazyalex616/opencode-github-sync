import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

// This script is never run by install, build or prepublish. Keep binaries
// outside dist/ so publishing the CLI does not ship a host-specific image.
const cwd = fileURLToPath(new URL("../companion/", import.meta.url));
const env = { ...process.env, CGO_ENABLED: "0" };
const { GOOS, GOARCH } = JSON.parse(
  execFileSync("go", ["env", "-json", "GOOS", "GOARCH"], { cwd, env, encoding: "utf8" }),
);
const win = GOOS === "windows";
const output = `../build/opencode-sync-${GOOS}-${GOARCH}${win ? ".exe" : ""}`;
mkdirSync(new URL("../build/", import.meta.url), { recursive: true });
execFileSync(
  "go",
  [
    "build",
    "-mod=readonly",
    "-trimpath",
    "-buildvcs=false",
    "-ldflags",
    `-s -w -buildid=${win ? " -H=windowsgui" : ""}`,
    "-o",
    output,
    ".",
  ],
  { cwd, env, stdio: "inherit", windowsHide: true },
);
console.log(`Built ${output.slice(3)}`);
