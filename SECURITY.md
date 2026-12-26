# Security Policy

## Supported versions

| Version | Supported |
| --- | --- |
| 2.x (current) | ✅ |
| 1.x (legacy, in the sibling `youtube` project) | ❌ |

Only the latest 2.x release receives fixes. If you self-host, update to the latest
tagged release and pull the newest `main` before reporting, since the issue may
already be fixed.

## What counts as a security issue

Please report these **privately**:

- Any way to make a video published **on or after 2022-11-30**, a live broadcast,
  an unavailable video, or a video with an unverifiable date get displayed or
  played (a cutoff bypass).
- Authentication or session flaws: bypassing the local-account password check,
  stealing or forging `bt_session`, session fixation, CSRF that changes library
  or account state, or username enumeration beyond what the API already returns.
- Cross-site scripting, HTML injection, prototype pollution, path traversal out of
  `public/`, SQL injection, open redirects, or denial of service that is cheap to
  trigger.
- Leaking another user's library, history, or credentials from a multi-user
  self-hosted instance.
- Supply-chain or build issues in the repository, including the Android app.

Not security issues: report ordinary bugs, YouTube-side extraction breakage
(with no cutoff bypass), UI glitches, feature requests, and documentation typos
through normal issues.

## How to report

**Do not open a public issue for a security problem.**

Use GitHub's private vulnerability reporting on the repository:

1. Open the repository's **Security** tab.
2. Click **Report a vulnerability**.
3. Describe the issue, affected version/commit, and reproduction steps.

If private reporting is not enabled on the copy you are using, open a minimal
public issue that only asks the maintainers for a private contact channel —
without details that could be exploited.

Helpful reports include:

- The affected surface (`/api/...`, UI route, Android app version, build commit).
- Exact steps to reproduce, including video IDs and dates observed.
- What you expected versus what happened.
- A suggested fix or a minimal patch if you have one.

## What to expect

This is a volunteer open-source project. We aim to acknowledge reports within
7 days, agree on a fix timeline based on severity, and credit reporters in the
release notes unless you prefer not to be named. Please give us a reasonable
window to ship a fix before public disclosure.

## Safe harbor

We will not pursue legal action or ask platforms to action accounts for good-faith
security research that follows this policy: testing only against your own
instance or with permission, avoiding privacy violations and data destruction,
and stopping as soon as you confirm a vulnerability. The cutoff guarantee is the
core promise of BeforeTube, so cutoff-bypass reports are especially welcome.
