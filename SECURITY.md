# Security Policy

## Supported versions

| Version | Supported |
| ------- | --------- |
| 2.0.0   | In preparation |
| 1.x     | Best effort |
| 0.x     | ❌        |

bunWay follows semantic versioning. The [2.0.0 security fixes](CHANGELOG.md) include breaking changes. No 1.x backport is guaranteed. Register auth before protected routes, static files and routers, then test anonymous requests against each entry point. Follow the [upgrade guide](docs/guide/upgrade.md) before deployment. Versions below `1.0.0` are no longer maintained.

## Reporting a vulnerability

Please email [shayanhussain48@gmail.com](mailto:shayanhussain48@gmail.com) with the subject line `SECURITY: <short summary>`.

Include as much detail as possible:

- A description of the issue and potential impact
- Steps to reproduce or proof of concept
- bunWay version, Bun version, and platform information

We aim to acknowledge reports within **72 hours**. If the issue is confirmed, we will coordinate a fix and release timeline with you. Please do not disclose vulnerabilities publicly until a fix has been released.

Thank you for helping keep bunWay users safe.
