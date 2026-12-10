const username = process.env.OPENCODE_SERVER_USERNAME || "opencode"
const password = process.env.OPENCODE_SERVER_PASSWORD || ""
const authorization = `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`
const signal = AbortSignal.timeout(5_000)
const runnerPort = process.env.MATRIX_PHASE2_RUNNER_PORT || "4097"

const checks = [
  ["OpenCode", "http://127.0.0.1:4096/global/health"],
  ["Phase 2 runner", `http://127.0.0.1:${runnerPort}/health`],
]

for (const [name, url] of checks) {
  const response = await fetch(url, {headers: {Authorization: authorization}, signal})
  if (!response.ok) throw new Error(`${name} health check returned HTTP ${response.status}`)
}

if (process.argv.includes("--session")) {
  const {mkdtemp} = await import("node:fs/promises")
  const directory = await mkdtemp("/data/projects/.offline-check-")
  const query = new URLSearchParams({directory})
  const headers = {Authorization: authorization, "Content-Type": "application/json"}
  const session = await fetch(`http://127.0.0.1:4096/session?${query}`, {
    method: "POST", headers, signal: AbortSignal.timeout(45_000),
    body: JSON.stringify({title: "Offline startup check"}),
  })
  if (!session.ok || !(await session.json()).id) throw new Error("OpenCode could not create an offline session")
  const commands = await fetch(`http://127.0.0.1:4096/command?${query}`, {
    headers, signal: AbortSignal.timeout(15_000),
  })
  if (!commands.ok || !(await commands.json()).some(command => command.name === "matrix-phase2")) {
    throw new Error("OpenCode did not register the Matrix Phase 2 command")
  }
}
