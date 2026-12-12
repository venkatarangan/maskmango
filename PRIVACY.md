# MaskMango privacy policy

Effective 12 December 2026. This page is also at [mask.mangoidiots.com/privacy/](https://mask.mangoidiots.com/privacy/).

MaskMango hides personal details in photos and PDFs. The short version: **your files never leave your device**, and MaskMango collects nothing about you.

## What happens to your files

- Photos and PDFs you add are read, searched and masked **inside your browser**, on your own device. They are never uploaded, and nothing about them (names, contents, text, sizes, metadata) is sent to the author, to GitHub or to anyone else.
- A file is held in your browser's memory while it is open on the page. It is discarded when you press Start over or close the tab. MaskMango never writes your files to disk, except the masked file you choose to download.
- On a phone, if you use the Share sheet to send a file to the installed app, the file is kept in a temporary browser cache for the moment it takes the page to pick it up, and is deleted at once (any leftover is deleted the next time the app opens).

## What MaskMango does not do

- No analytics, no tracking, no advertising, no cookies, no accounts or sign-up, no error-reporting service, no fingerprinting.
- No third-party scripts, fonts, images or other content. Everything the app needs is served from `mask.mangoidiots.com` itself, and a strict Content-Security-Policy tells your browser to refuse connections to anywhere else.

## What is stored on your device

- **Settings.** If you change a setting (what to mask, mask colour, noise level, extra document languages, whether to use a random file name, and so on), only your choice is saved, in your browser's local storage under the key `maskmango.settings.v1`. "Reset to defaults" in Settings removes it. It never leaves your device and contains nothing about your files. What you type while reviewing a file (searches and mask labels) is never saved.
- **The app itself.** The browser's service worker keeps a copy of MaskMango's own code, text-recognition engine and English language data so the app works offline. Optional parts (QR and barcode reader, face, number-plate and small-text models, extra document languages) are fetched the first time they are needed and then cached the same way. These are the app's own files, not yours. Clearing the site's data in your browser removes all of it.

## Downloads, and the one future exception

The engines, models and language files above are downloaded **from this site only**, never from a third-party server. The current version of MaskMango contacts no other host.

A later version may add optional on-device AI features whose models are too large to host here. If that ships, those models would be downloaded from Hugging Face (huggingface.co) only after you switch the feature on, with a notice first; your documents would still never be sent anywhere. This is planned, not part of the current version, and this policy and the app's security policy would be updated before it was released.

## Hosting

MaskMango is a static website hosted on [GitHub Pages](https://pages.github.com/). MaskMango has no server of its own and the author does not receive or keep any visitor logs. GitHub, as the host, may process technical data such as your IP address and browser details when you load the site, as described in the [GitHub General Privacy Statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement).

## Links to other sites

The About page links to GitHub, [mangoidiots.com](https://mangoidiots.com), [thefoundercatalyst.com](https://thefoundercatalyst.com) and others. If you follow a link, that site's own policy applies.

## Open source, so you can check

All of this can be verified. Open your browser's developer tools on the Network tab and use the app: every request goes to `mask.mangoidiots.com`. Turn on Offline and it still works. The [source code](https://github.com/venkatarangan/maskmango) is public, and an automated test fails the build if any request leaves the site.

## Changes

If this policy changes, the new version and its date will be published here, and the history is in the repository.

## Contact

Questions or concerns: open an issue at [github.com/venkatarangan/maskmango/issues](https://github.com/venkatarangan/maskmango/issues).
