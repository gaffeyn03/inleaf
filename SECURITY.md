# Security

Please report vulnerabilities privately through this repository's GitHub Security advisories when available. Do not publish private manuscripts, credentials or working exploit details in public issues.

inleaf runs local LaTeX with shell escape disabled. TeX is a local program with the user's filesystem permissions; compile projects you trust. ZIP import rejects unsafe paths and previews changes before applying them. AI changes require confirmation and create recovery points.

The explicit setup command downloads TinyTeX from its official GitHub release, verifies the asset SHA-256, installs in a user-owned directory, and never replaces an existing TeX distribution. Opening a project or compiling it does not run an installer.
