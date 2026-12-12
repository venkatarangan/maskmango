# MaskMango

A free, open-source tool that hides personal details in photos and PDFs, right in your browser. Your files never leave your device.

**Use it at https://mask.mangoidiots.com** · A [mangoidiots.com](https://mangoidiots.com) project, sibling of [PDFMango](https://pdf.mangoidiots.com) · Generated with Claude ([how it was built](prompts/firstprompt.md))

## Features

- **IDs and documents.** Aadhaar, PAN, passport (with its machine-readable lines), voter ID, driving licence, US SSN, bank and card numbers, phones, emails, dates of birth, names and addresses, plus QR codes and barcodes.
- **Photos.** Faces, vehicle number plates and phone numbers on signs.
- **PDFs and images in, same format out.** JPEG, PNG, WebP and PDF (digital or scanned, up to 10 MB and 50 pages). The mask is drawn into the pixels, and the output carries no text layer and none of the original's metadata. PDF pages are read from their text layer and also from scans and pictures, filled-in forms, typed notes, stamps and text drawn as shapes. It downloads under a random file name unless you turn that off.
- **Review.** Show what is under any mask, tap a word or draw a box to mask more (and copy the box to every page), switch whole categories off, undo. **Double-check** then reads the finished file again and reports what it can still find.
- **Page text.** For finer control, see the text read from each page. Mask a word, a line or everything between two words, then the same on all pages; search every page and tick the matches you want; spot stored text that cannot be seen.
- **Keep the last 4.** An Aadhaar, SSN, card, account or phone number can stay recognisable with only its last four digits readable.
- **Labels.** Write `[NAME]`, `[PHONE]` or your own label on the masks, so a person or an AI reading the file knows what was there.
- **Private and offline.** No upload, sign-up, ads, cookies or tracking. Works offline after the first visit (the optional models are kept once they have been used) and installs as an app on phones.

Detection is best effort: run Double-check and look through every page before you share a file. A mask's size still hints at how long the hidden text was, and a PDF whose stored text differs from what the page shows can get past the first reading (Double-check reads the finished pages themselves).

## Screenshots

| Masked PDF | Masked ID image | On a phone |
| --- | --- | --- |
| <img src="screenshots/03-result.png" alt="A masked payslip PDF with summary chips" width="380"> | <img src="screenshots/06-result-id.png" alt="A masked ID card image" width="380"> | <img src="screenshots/07-phone-result.png" alt="The result on a phone" width="190"> |

<img src="screenshots/09-page-text.png" alt="The page text beside the preview, with labels such as [PHONE] on the masks" width="760">

More in [screenshots/](screenshots/) (home, progress, Edit mode, page text, Double-check, dark theme), made from synthetic test files only.

## Verify it yourself

Open https://mask.mangoidiots.com with the browser's developer tools on the **Network** tab: every request goes to the site itself, and with the tab set to **Offline** the app still works.
The strict Content-Security-Policy is in the page source, and an automated test fails the build if any request leaves the site.

## Develop

Needs Node 22 or newer.

```sh
npm install
npm run dev      # dev server
npm run build    # production build into dist/
npm test         # unit tests (Vitest)
npx playwright install chromium && npm run test:e2e   # browser tests, after a build
```

Architecture, models and licences, adding a detector, testing and deployment are in [DEVELOPER.md](DEVELOPER.md). Version history: [CHANGELOG.md](CHANGELOG.md).

## More

[Privacy policy](PRIVACY.md) · [Third-party notices](THIRD_PARTY_NOTICES.md) · [Original spec and plan](prompts/firstprompt.md)

Licensed under the [MIT licence](LICENSE). The mangoidiots name and logo are Venkatarangan Thirumalai's own branding.
