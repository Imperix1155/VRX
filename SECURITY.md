# Security

VRX keeps your sign-ins to VRChat and ChilloutVR, so a security problem in VRX matters. Thank you
for telling us about one.

## Report a problem

**Please do not write about it in an issue, a pull request or anywhere public.**

1. Open the [Security page](https://github.com/Imperix1155/VRX/security) of the repository.
2. Press **Report a vulnerability**. You need a GitHub account. Only the people who take care of VRX
   can read what you send.
3. Say which version of VRX and which system you have, what happens, and how to see it happen.

If the button is not there, open an [issue][issue] that only asks for a private contact. Do not say
what the problem is.

Leave out passwords, codes, sign-ins and anything about other people. If you think that somebody
else could use your account, sign out in VRX and change your password on the platform first.

A problem in VRChat or ChilloutVR itself belongs to that platform, not to VRX.

You get an answer within 5 days, and hear how it goes on. When it is fixed, the notes of that
version name you, if you want that.

## Which versions get fixes

Only the newest version of each channel. **Settings** → **About** says which one you have and looks
for a newer one. Please update before you report something: [INSTALL.md](docs/INSTALL.md) says how.

## What VRX does to keep you safe

- Your password goes to its platform only, and is never saved.
- What keeps you signed in is in the credential store of your computer, never in a file of VRX.
- VRX has no server, no telemetry and no analytics. It talks to the platforms you turn on, and to
  GitHub for updates. [PRIVACY.md](docs/PRIVACY.md) has all of it.
- Everything it sends over the internet goes over a secure connection.
- It treats what comes back as untrusted: it reads only so much, and keeps only what it knows.
- It checks an update against the size and the checksum of the release before it installs it.
- It reads the sign-in of another program only when you press for it, and never writes into the
  folder of another program or a game.
- It checks a link before your computer opens it.
- The log has nothing in it about who you or your friends are.

No app can protect a sign-in from a harmful program that already runs on your computer.

While VRX is made:

- VRX's own code uses only the part of Rust that the compiler checks for memory mistakes.
- Every change is searched for secrets, and the packages in it for known problems.
- GitHub builds what you download from the public code, and signs where it was built. With GitHub's
  command line tool, you can check a file: `gh attestation verify FILE --repo Imperix1155/VRX`.

[issue]: https://github.com/Imperix1155/VRX/issues/new?template=feature_request.yml
