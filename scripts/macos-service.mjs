#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const label = "com.ai-risk-desk.automation";
const plist = path.join(os.homedir(), "Library", "LaunchAgents", `${label}.plist`);
const domain = `gui/${process.getuid?.() ?? 0}`;
const action = process.argv[2];

function xml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function unload() {
  try {
    execFileSync("launchctl", ["bootout", `${domain}/${label}`], { stdio: "ignore" });
  } catch {
    // The service is not currently loaded.
  }
}

if (process.platform !== "darwin") {
  console.error("This service installer supports macOS only. Use Docker Compose on other systems.");
  process.exit(1);
}

if (action === "install") {
  if (!fs.existsSync(path.join(root, ".next", "BUILD_ID"))) {
    console.error("Build the application first with npm run build.");
    process.exit(1);
  }
  const logs = path.join(os.homedir(), "Library", "Logs", "ai-risk-desk");
  fs.mkdirSync(logs, { recursive: true });
  fs.mkdirSync(path.dirname(plist), { recursive: true });
  const searchPath = [...new Set([path.dirname(process.execPath), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"])].join(":");
  const content = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(process.execPath)}</string>
    <string>${xml(path.join(root, "scripts", "supervisor.mjs"))}</string>
  </array>
  <key>WorkingDirectory</key><string>${xml(root)}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>${xml(searchPath)}</string>
    <key>NODE_ENV</key><string>production</string>
    <key>PORT</key><string>${xml(process.env.PORT || "3000")}</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>5</integer>
  <key>ExitTimeOut</key><integer>20</integer>
  <key>StandardOutPath</key><string>${xml(path.join(logs, "service.log"))}</string>
  <key>StandardErrorPath</key><string>${xml(path.join(logs, "service-error.log"))}</string>
</dict>
</plist>
`;
  unload();
  fs.writeFileSync(plist, content, { mode: 0o644 });
  execFileSync("plutil", ["-lint", plist], { stdio: "inherit" });
  execFileSync("launchctl", ["bootstrap", domain, plist], { stdio: "inherit" });
  console.log(`Installed ${label}. Logs: ${logs}`);
} else if (action === "uninstall") {
  unload();
  fs.rmSync(plist, { force: true });
  console.log(`Removed ${label}.`);
} else if (action === "status") {
  try {
    execFileSync("launchctl", ["print", `${domain}/${label}`], { stdio: "inherit" });
  } catch {
    console.log("The AI Risk Desk service is not installed or running.");
    process.exitCode = 1;
  }
} else {
  console.error("Usage: node scripts/macos-service.mjs install|uninstall|status");
  process.exit(1);
}
