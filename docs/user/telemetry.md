# Product usage data and diagnostics

In this personal desktop build, product analytics and T3 Connect relay tracing are off by default. The Mac personal launcher also disables OpenTelemetry export and app updates. Local logs and performance counters remain available for troubleshooting.

A model request sends its prompt and selected context to the provider you use. Opening a GitHub Project contacts GitHub through the server's signed-in CLI. Connected tools, provider updates, T3 Connect and feedback have their own network settings.

## Product usage events

The server has no bundled analytics endpoint or key. To send events to your own compatible collector, set `T3CODE_TELEMETRY_ENABLED=true`, `T3CODE_TELEMETRY_HOST` and `T3CODE_TELEMETRY_KEY` when starting a standalone server. This creates a hashed installation ID. Events can include provider, model, reasoning effort, permission mode, duration, outcome and token counts. The web and desktop clients omit analytics device and account identifiers when connecting.

## Relay connection diagnostics

Relay tracing requires explicit telemetry opt-in and a configured trace destination. It can include connection timings, request paths, environment and thread IDs, and error types. `DO_NOT_TRACK=1` or a [managed policy](./managed-policy.md#other-capabilities) disabling telemetry blocks both product analytics and relay traces.

The mobile apps have separate crash reporting and connection trace controls in **Settings → About T3 Code → Diagnostics**.

## Agent feedback

Optional tool for agents to report T3 Code bugs or missing capabilities. Configure in **Settings → Labs → Agent feedback**:

- **Off** (default): Feedback tools and `t3 feedback` are disabled.
- **When I ask**: Agents submit a report only when you ask, shown as an interactive approval card before anything leaves your machine.
- **Automatic**: Also sends minimal automated reports (problem kind + tool/command name only—no text or conversation) when an agent hits a T3 tool failure; enables `t3 feedback` CLI reporting (up to 10/hour).

Approval cards show exact payloads (expected/actual/workaround, turn outline with no text, and optional **Include the conversation** up to 16 KB). File paths, usernames, hostnames, git remotes, and secret-like strings are scrubbed before saving, and reports use one-off random IDs. Inspect local reports with `t3 feedback list [--json]`.

## Agent activity for mobile notifications

**Settings → Sharing & access → Publish agent activity** sends project/thread titles, model names, and turn status to the T3 Connect relay for [mobile notifications and live activities](./mobile-notifications.md). This is independent of telemetry—turn it off directly on the host if you don't want it.

## Export diagnostics to your own OpenTelemetry receiver

The personal Mac launcher sets `T3CODE_OTEL_SDK_DISABLED=true`. For a standalone server with OpenTelemetry enabled, open **Settings → Maintenance → Diagnostics** (per environment) and enter OTLP HTTP endpoints (e.g. `http://localhost:4318/v1/traces`), save, and restart the server. Use **Test** to verify connectivity.

`T3CODE_OTLP_*_URL` and standard `OTEL_EXPORTER_OTLP_*` env vars override saved settings (use `T3CODE_OTLP_HEADERS` / `T3CODE_OTLP_PROTOCOL=http/protobuf` or the standard `OTEL_EXPORTER_OTLP_*` equivalents for auth and protobuf). Saved endpoints are sent without headers (neither `T3CODE_OTLP_HEADERS` nor `OTEL_EXPORTER_OTLP_*HEADERS`). For a collector that needs auth headers, set its endpoint with `T3CODE_OTLP_*_URL` plus `T3CODE_OTLP_HEADERS`, or with `OTEL_EXPORTER_OTLP_ENDPOINT` / `OTEL_EXPORTER_OTLP_<SIGNAL>_ENDPOINT` plus the matching `OTEL_EXPORTER_OTLP_[<SIGNAL>_]HEADERS`.
