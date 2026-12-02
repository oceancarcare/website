# Ocean Car Care Website

Static React site for Ocean Car Detailing ZPA, deployed to GitHub Pages.

## Project files

- `index.html` — page shell and CDN-loaded React, React DOM, and HTM libraries.
- `app.js` — site components, page content, and interactions.
- `styles.css` — responsive layout, theme, and image styling.
- `assets/` — logo, images, and cinematic detailing video clips.
- `assets/hero-car-loop.mp4` — looping home page hero video.
- `assets/gallery/` — photo assets used by the gallery page.
- `assets/cinematic-sequence/clips/` — five video cuts scrubbed by scrolling through the detailing sequence.
- `.github/workflows/static.yml` — GitHub Pages deployment workflow.

## Preview

Open `index.html` in a browser. The site loads its JavaScript libraries and fonts from CDNs, so an internet connection is required.

Changes pushed to `main` are deployed by the GitHub Pages workflow.


## Assets admin

Open `/admin/` on the GitHub Pages site to browse and manage supported image and video assets throughout `assets/`. Sign in with a fine-grained GitHub personal access token scoped to `oceancarcare/website`, with repository Contents read/write permission. The token stays in browser memory only. The admin lists individual asset folders without a combined all-assets view or filename search. Files outside `assets/gallery/` can only be replaced, and replacements must keep the existing extension. Gallery folders support uploads, replacements and deletion. Uploads accept AVIF, BMP, GIF, HEIC, HEIF, JPEG, JPG, PNG, SVG, TIF, TIFF, WEBP, MOV, MP4, M4V and WEBM, with a 20 MB browser upload limit. Larger files can take longer to upload and can increase page loading time. Gallery descriptions and ordering remain available for direct files in `assets/gallery/` and are stored in `assets/gallery/gallery.json`.

## Cloudinary media paths

The Cloudinary sync workflow mirrors each supported file under `assets/` into `home/assets/`, preserving its subfolders and filename. For example, `assets/gallery/i-d1.webp` is stored in Cloudinary as `home/assets/gallery/i-d1` and delivered from that matching public ID. After changing this path format, run **Actions → Sync media to Cloudinary → Run workflow** once to upload the existing media into the new locations.
