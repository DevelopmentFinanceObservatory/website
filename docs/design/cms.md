# Editable site copy with Sanity

Staff at ONE Data edit the site's text, links, and images in Sanity and see the change on the site without a developer and without a deploy. Developers own the pages and their layout, so an editor cannot add a page or add, remove, or reorder a section. The build covers the home page's hero and metadata, the About page, the AI policy, the Publications page and each publication, the tab title of `/studio` and its landing's introduction, example prompts, and guest limit message, the heading of `/data`, the sentence under it, its title and description, the searches suggested under its prompt and the home page's, and the labels of the figures beside both, the same heading and metadata for `/data/sources`, the Roadmap's heading, introduction, metadata, and request form, the Library's text, the header and footer menus, the footer's statement and contact copy, and the default title, description, and share image of a page that sets none of its own. It runs locally against the `development` dataset of ONE Data's Sanity project, and it is not deployed.

This document opens with the design at a glance, the approach for the full build, and what ONE Data needs to provide. The choices and risks Ode settles itself follow them. The full build serves a copy held in memory, as the site serves the docs corpus, in place of the spike's webhook and Next's cache. [What the full build changes][] lists the difference. `docs/editing.md` is the guide for editors, and `docs/development.md` ("The CMS") has the local setup.

## Contents

- [At a glance][]
- [Proposed approach][]
- [Requests to ONE Data][]
- [Settled by Ode][]
- [Screenshots][]
- [Reference][]
    - [What the build holds][]
    - [What the full build changes][]
    - [Request flow][]
    - [How fresh the site is][]
    - [When a read fails or a check refuses][]
    - [Content model][]
    - [Roles][]
    - [Settings and secrets][]
    - [Rollout and rollback][]
    - [Test plan][]
    - [Acceptance tests][]
    - [Run it locally][]

## At a glance

### Who talks to what

```mermaid
flowchart TB
    editor([Editor])
    visitor(["Visitor's browser<br/>keeps the menus of an open tab"])
    subgraph sanity [Sanity]
        studio["Studio<br/>*.sanity.studio"]
        lake[("Dataset<br/>the source of truth")]
    end
    build["Image build<br/>reads and checks the copy"]
    cloudflare["Cloudflare<br/>caches no HTML"]
    subgraph instance ["The site, on each Cloud Run instance"]
        snapshot["Snapshot<br/>in the image"]
        copy[("Copy in memory<br/>the last that passed the checks")]
        pages[("Rendered pages<br/>fresh 60 s")]
        status["GET /api/cms/copy"]
    end
    editor -->|edits and publishes| studio
    studio -->|writes| lake
    build -->|one GROQ query| lake
    build -->|writes| snapshot
    snapshot -->|until the first good read| copy
    copy -->|"reads at startup,<br/>then at most once a minute"| lake
    visitor -->|asks for a page| cloudflare
    cloudflare --> pages
    pages -->|render from| copy
    status -->|reports on| copy
```

Sanity's dataset is the source of truth for the copy. Each instance holds one copy in memory, made of the last version of each document that passed the site's checks. It starts from the snapshot the build wrote into the image, reads Sanity before it takes traffic, and reads again at most once a minute. A page renders from the copy in memory and never waits on Sanity. The visitor's browser talks to the site only. The Studio is hosted by Sanity and talks to Sanity from the editor's browser, so the site serves none of it.

### The life of a change

```mermaid
flowchart TB
    subgraph code ["A new field or page, made by a developer"]
        direction TB
        pr["Pull request into dev<br/>schema, reader, and copy file,<br/>the field optional in the reader"] --> dev["Dev site and development Studio<br/>on the development dataset"]
        dev --> release["Release pull request into main"]
        release --> prod["Production site and production Studio"]
        prod --> fill["Editors fill the new field<br/>and publish it"]
        fill --> require["Pull request that makes<br/>the field required, if it must be"]
    end
    subgraph copy ["A change to the copy, made by an editor"]
        direction TB
        edit["Edit a document<br/>in the production Studio"] --> draft["Draft<br/>seen in the Studio's preview,<br/>shared by the document's editors"]
        draft --> publish["Publish that document"]
        publish --> live["Live on the site<br/>within about two minutes"]
        live -.->|a mistake| restore["Restore an earlier version<br/>in the Studio, kept 90 days"]
    end
```

- **Copy goes live one document at a time.** Publishing `homePage` publishes that document and nothing else. There is no release step and no deploy, and nothing moves from `development` to `production`, since `development` holds test content for developers.
- **Editors of one document share its draft.** Two editors in a document see each other's edits as they type, and Publish sends the whole draft, the other editor's unfinished edits included. `navigation` holds every menu, so two people changing menus at the same time share one draft.
- **What can be edited is code.** A new field, module, or page type follows the site's own path from `dev` to `main`. Once a site reads a dataset, the reader treats a new field as optional until both datasets hold it, because the site refuses a document that lacks a required field. Before then every field the design needs is required, and step 2 of [Rollout and rollback][] checks each dataset and fills the fields its documents lack.
- **Sanity's own bundling is left alone.** The Studio also offers releases, which publish the drafts of several documents together, and scheduled publishing. The design does not depend on either. A document published that way reaches the site at the next read, as any other does.

## Proposed approach

Eleven decisions carry the design. Each states what is proposed, why, and what it costs or rules out.

### 1. Sanity holds copy, and the pages stay in code

Editors change text, labels, links, and images. Each page of the site is a hand-built route, so an editor cannot create a page or add, remove, or move a section. A new page is code, made through a pull request. Counts, source lists, source and publisher details, the examples a search answer offers, and Library artifacts come from the APIs and the database. The searches suggested under the data prompt are copy, and an editor runs each one before publishing it. [The home page, region by region][] shows what this means on one page.

The full build covers the header and footer menus, the footer, the home page's hero, About, the AI policy, publications, and the Studio, Library, Data, Sources, and Roadmap pages.

This rules out a page builder, where editors compose pages from blocks.

### 2. One document per page, made of reusable modules

A page is a singleton, which is one document with a fixed id that the Studio cannot create, duplicate, or delete. Its fields are modules, apart from a section only that page has, which stays a group of fields on the document. A module is an object type defined once in the Studio's schema, with one reader function on the site, and any page document can hold it.

The spike has two modules, `hero` and `seo`, and `homePage` holds one of each. The About page draws the same `Hero` component, so an `aboutPage` holds the same `hero` module. Each page sets how it draws the module (`HERO_PAGES` in `src/lib/cms/content.ts`): the anchors its button may lead to, the rows of headline its panel holds, and whether it shows an introduction and a credit line. The home hero holds two rows above an introduction and a credit line, and the About hero three rows with neither, so the Studio hides those two fields on About.

This rules out one `page` collection with a free list of modules on each page, where an editor could add a page that has no route, or reorder sections whose order the layout fixes. Repeated items, such as publications, are collections (see [Content model][]).

### 3. The site serves the last copy that passed its checks

The site's code holds no copy of its own. The copy comes from one of three places, each read through the same checks.

| Where                     | When                                                                                                                                                         |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Sanity                    | A server with `SANITY_PROJECT_ID` set reads it at startup and at most once a minute after that.                                                              |
| The snapshot in the image | `pnpm build` reads the copy once and writes it into the build, and `next build` prerenders from it. A server starts from it and serves it until a good read. |
| The copy file             | CI and local work set `CMS_COPY_FILE` to `src/lib/cms/test/fixtures/copy.ndjson`, and a build with no project id takes its snapshot from that file.          |

A document that fails a check is refused whole, and the site keeps serving the last version of it that passed, from an earlier read or from the snapshot. The other documents of the same read go live. A refusal logs one `cms_copy_refused` line at ERROR, naming the document, the field, and the reason, and each later read that finds the same version logs it again, so an alert on that line stays open until an editor publishes a version that passes.

- A half-filled or malformed document leaves its page as it was last published.
- A Sanity outage leaves every page as it was at the last good read.
- The copy file is the seed for a new dataset and the copy CI renders, in one format (`sanity dataset import` reads it as it is).

The cost is a deploy that depends on Sanity, since the build fails when it cannot read the copy or refuses a document (see [Settled by Ode][]), and a new field that ships optional in the reader until editors fill it.

### 4. Limits come from the layout and are checked twice

A field has a length limit where the design has a fixed box. The home hero's panel has a fixed height on desktop, so its headline holds two lines that each fit one row of the panel, and its introduction 240 characters. A row holds about 20 letters, fewer of the wide ones, so the site measures each line with the widths of the headline's type (`headlineMisfit`). The Studio states the limit and refuses to publish past it. The site checks again when it reads, since Sanity enforces no schema on a write through its API, and refuses the document. The Studio imports the limits and the address checks from the site's own module (`src/lib/cms/content.ts`), so a version the Studio publishes passes the site's checks.

### 5. One loader reads Sanity, and each instance holds the copy in memory

Only the modules in `src/lib/cms/` read Sanity's API, and the image route `src/app/cms-images` fetches images from Sanity's CDN. `src/lib/cms/loader.ts` hands the rest of the site a `SiteCopy`, a typed object with no Sanity types in it. Pages and components read `SiteCopy` and import nothing from Sanity, so another CMS would replace the loader alone. The loader follows the docs corpus's pointer (`src/lib/docs/source/pointer.ts`).

- **At startup.** `register()` in `src/instrumentation.ts` reads Sanity before the server takes requests, beside the docs corpus load and inside the same 8-second wait. Cloud Run's startup probe holds traffic until `register()` resolves, so every render on a new instance uses Sanity's copy. A prerendered page is the exception. Its visits on a new instance get the render from the build until that render is 60 seconds old by its file's time, and the first visit after that starts a render from the copy in memory, which the next visit gets. The read gives up at the end of the wait, not after 3 seconds, because the docs load holds the event loop for seconds and a shorter timer could abort an answer that has arrived. A read that fails or times out leaves the instance on its snapshot, and the first render 60 seconds after the read started reads again. A production server with no copy to start from refuses to start, and under `next dev` each page shows the error.
- **After that.** A render that finds the copy older than 60 seconds starts one read and uses the copy it finds. Renders that start while a read runs share it. A page that renders on each request, as the docs pages do, renders on every visit. A prerendered page served from its last render reads nothing, so it starts a read only at its refresh, once a minute. The read runs inside a request because Cloud Run throttles the CPU of an instance between requests, so a timer cannot be trusted to fire, as `pointer.ts` states for the docs.
- **After a quiet spell.** The copy is one per instance and holds every document the site reads, so a render of any page starts the read, and the copy does not age page by page. A page's render does. A prerendered page keeps its last render, so the first visitor to a page nobody opened for a while is answered with that render while the page renders again, and that render starts the read and uses the copy as it was. The next visitor gets that render, and the visitor after the page's next refresh, a minute later, gets the new copy. A page that renders on each request, as the docs pages do, shows the copy as it stands, so its second visit after the read shows the publish.
- **Pages.** The root layout sets a revalidate period of 60 seconds, so a prerendered page renders again from the copy in memory once a minute while it is visited. Next serves the page it holds while that render runs.

The dataset is public, so the site reads published documents with no token. One read is one request, so an instance that serves requests all month makes at most 43,200 a month. Growth includes 250,000 API requests a month and bills 1 USD for each further 25,000.

The period is 60 seconds because of that quota. Five production instances make 216,000 reads a month, inside the plan. A read every 10 seconds makes 259,200 a month on one instance, past the plan alone. An editor making quick changes sees each one in preview ([decision 10][Preview before publish]) before publishing, so the period does not slow the editing.

The webhook, its route, its secret, the second expiry, and `expireTime` go. An instance learns of a publish at its next read.

### 6. A status route reports each instance's copy

`GET /api/cms/copy` answers, as `/api/docs/corpus` does for the docs, with where the instance's copy came from (`source`: `sanity`, `snapshot`, or `file`), when it was last read and how old it is (`read_at`, `age_seconds`), whether the last read of Sanity succeeded (`last_read`), and the ids of the documents it refuses (`refused`). The route is public, so why a read failed and where a document is refused are in the logs alone. It answers 200 when the last read succeeded and no document is refused, and 503 otherwise. A server with no project id reports the copy it started from and answers 200. It is never cached. A call past the 60 seconds runs the read that is due and answers after it, and a call inside them reads nothing from Sanity. Each call reports the instance that answers it. `docs/development.md` lists the fields.

### 7. The Studio is a folder of this repository, hosted by Sanity

`cms/` is a separate package with its own lockfile, deployed with `sanity deploy` to a `*.sanity.studio` address. A schema change, its reader, and the copy file go in one pull request. The Studio is a static app that talks to Sanity from the editor's browser, so the site serves none of it.

This rules out two other homes. In its own repository a field takes two pull requests merged in order. As a route inside the site, `/studio` is the DFO Studio and the Studio's lockfile names 472 packages the site does not have.

### 8. One Sanity project, two public datasets, and a Studio for each

`production` serves the live site, and `development` serves the dev deployment and local work. Growth includes two datasets. Each dataset has its own Studio at its own address. The production Studio is built from `main` and the development Studio from `dev`, so a Studio's schema is the one its site reads. A Studio edits one dataset, fixed when it is built, and a Studio on any dataset other than `production` names it in its title. Editors are given the production Studio's address.

Content does not move between the datasets. Editors write in `production`, and a copy from one dataset to the other is an export and an import by an Administrator.

Public means that anyone can read published documents, and that nobody can read drafts or write without signing in. The copy is text the site publishes, so a private dataset would add a read token to guard text that is public.

### 9. Editors hold Sanity's Editor role, on the Growth plan

Everyone who edits holds the Editor role and publishes, so the control on publishing is the list of Editors. Growth costs 15 USD per seat per month, and every member other than a Viewer is a seat, Administrators included. The free plan has two roles, Administrator and Viewer, and custom roles need Enterprise. An Editor account edited and published text, labels, links, and the contact address, and was refused the project's tokens, webhooks, CORS origins, and datasets.

### 10. Preview before publish, through the Presentation tool

An editor sees a draft on the site before publishing it, inside the Studio's Presentation tool, which shows the site beside the document, opens the document of the page it shows, and lets the editor click a piece of copy to open its field.

- The tool writes a secret into the dataset, which lasts an hour, and opens `/api/cms/preview` with it and the page. The route asks Sanity for the secret with a Viewer token (`SANITY_READ_TOKEN`), turns on Next's draft mode for that browser, and redirects to the page. It answers 404 without the token and 401 for a secret Sanity does not hold, so a visitor cannot turn draft mode on, and counts its calls per address, 30 a minute, since each asks Sanity.
- In draft mode each render reads every document with the token, its draft where it has one, and skips the copy in memory (`loadDraft` in `src/lib/cms/loader.ts`, and `src/lib/cms/draft.ts`). A page's own copy, its header, and its footer come through `loadPageCopy`, which reads it. Metadata and link previews read the published copy, since the preview shows the page. Visitors never reach this path.
- Sanity marks preview text with invisible characters that lead the click to its field. The loader strips them before its checks, so a length limit counts what the editor typed, and gives each text of a document that passes its characters back. Addresses, dates, searches, example prompts, the contact address, and metadata keep none, since the characters break them (`UNMARKED` in `draft.ts`).
- A draft that fails a check shows the published version of its document, and a bar at the foot of the page names the document, the field, and the reason. A new item that fails stays off the page. The Studio marks the same field as it is typed. The bar's button leaves draft mode.
- The overlay that draws the click targets (`@sanity/visual-editing`, which needs `styled-components`) is a chunk a page loads only in draft mode inside the Studio (`src/components/organisms/DraftPreview/VisualEditing.tsx`). The Studio's perspective menu (drafts, published, or a release) picks what the page reads, through a cookie the preview route sets and the overlay changes.

The rest of the build does not depend on preview. It adds one secret on the service, one variable for each Studio (`SANITY_STUDIO_PREVIEW_URL`), two routes, and the Presentation tool. A Studio built without the variable has no Presentation tool, and a site without the token turns no draft mode on.

### 11. Images start with the publication covers

The home page shows no image an editor would replace.

- **Drawn by code.** The hero's map and grid, the network behind Download a Dataset, the logo, and the wordmark are code and SVG components. They are brand and layout, and they stay in code.
- **Generated from data.** The cards in Create a Canvas are charts the Studio's own card components draw from data (`src/content/home/cards.json`). They are generated, and they stay out of the CMS.
- **Out of the page.** The section that shows what others built holds three case images (`public/images/cases`) and is left out of the home page until there is real work to show.

The site's editorial images are the publication covers on `/about/publications` and the image a link to the site shows. The `publication` type and the site settings in [Content model][] carry them. The funders' logos follow when the footer shows them, and the case images when the cases section returns.

An image field is drawn in a box of a fixed ratio. The editor crops the upload and marks a hotspot in the Studio, and the site asks Sanity for the largest part of the crop at the box's ratio, centred on the hotspot, so an upload of another ratio is cut to fit and the layout does not move. A field takes JPEG, PNG, and WebP, and SVG where it allows one. The Studio and the site refuse an image that is missing, of a format the field does not take, or too small for its box before or after its crop, so the site never shows an image enlarged. Sanity serves an SVG as uploaded, so the crop applies to raster uploads, and the site fits an SVG cover into its box itself, so a cover in SVG needs the proportions of its box, within 2%. Where the image is served from is under [Settled by Ode][].

## Requests to ONE Data

1. **Growth for the Sanity project after its trial.** ONE Data's Sanity project holds the `production` and `development` datasets on a Growth trial, and the Editor role needs Growth. Each Editor and each Administrator is a seat at 15 USD a month, and Viewers are free. Five production instances that serve requests all month make 216,000 of the plan's 250,000 API requests a month, and the dev service, the builds, and preview share the rest. Each further 25,000 costs 1 USD.
2. **The editors.** Who edits the site. Each of them holds the Editor role.
3. **Two settings for each environment** through `infra`, which are `SANITY_PROJECT_ID` and `SANITY_DATASET`, both on the Cloud Run service and as variables of the GitHub environment, since the image build reads the copy. For preview, a token with the Viewer role as the secret `SANITY_READ_TOKEN` on the service, and the site's address as the variable `SANITY_STUDIO_PREVIEW_URL` of the GitHub environment, which the Studio's build reads.
4. **An uptime check and an alert** through `infra`, as the docs have: a check on `/api/cms/copy`, and an alert on `cms_copy_refused` log lines.
5. **A Sanity deploy token as a CI secret.** Each deploy of an environment ends with a job that deploys its Studio, which needs a token with the Deploy Studio role as the secret `SANITY_AUTH_TOKEN` of both GitHub environments. A person with the Administrator role makes each Studio's first deploy, which sets its hostname and prints the app id that goes in the variable `SANITY_STUDIO_APP_ID`. In production the release reviewers approve or reject the Studio's job as well as the site's, since the next release queues behind a run that waits.
6. **A run on the dev deployment.** Several instances, a start from zero, and reads with Cloud Run's CPU throttled between requests are untested (see [Test plan][]). Either access to the dev service's logs and settings, or a run of the test plan there by the maintainers.

## Settled by Ode

These are choices and risks Ode owns. Each states what is proposed and how it is checked. None needs an answer, and an objection to any of them is welcome.

- **A refusal is per document.** A publish is per document, so a bad version of one page holds back that page alone. A field that fails refuses its whole document, since the fields of a document are drawn together, as the two lines of a headline are.
- **A build that cannot read the copy fails.** An image then always holds a copy that passed the checks, and a deploy that fails on a Sanity outage is run again. The alternative, a build that falls back to the copy file, would ship copy older than the last publish.
- **Pages stay prerendered.** The docs pages render on each request. The site's other pages keep their prerendered render, refreshed once a minute while visited, which costs up to a minute more before a publish shows and serves the page as it was to the first visitors after a quiet spell. Rendering every page on each request would remove both and render every page for every visitor.
- **How fresh the site is.** [How fresh the site is][] derives the bounds from the periods and gives the figures measured on a production build. The dev deployment measures them again ([Acceptance tests][]).
- **Who pays for the 60-second period.** The running service does. An instance renders a page again at most once a minute while the page is visited, and reads Sanity at most once a minute. The build reads Sanity once.
- **Long headlines.** The hero keeps its two-line limit. Its panel has a fixed height on desktop, and a third row of headline is cut off at the top. Each line is measured against a row of the panel on desktop, a word of it against a tablet's row, and each phone line against a phone's row, from a table of the type's letter widths taken in Chrome, so a line of wide letters is refused before it wraps. Kerning only narrows a line, so the table errs wide, and a change to the hero's type or panel measures the table and the rows again. A hero whose panel grows is a design change outside this work.
- **The link preview.** The card the site draws for a link preview (`shareCard` in `src/lib/cms/shareCard.tsx`) and its alternative text (`siteCard` in `src/lib/cms/loader.ts`) read a page's headline, so an edited headline reaches the link preview. `/opengraph-image` draws the home page's hero, which every page that names no card of its own shows, and `/page-card/<page>` draws About's hero and the heading of each other page whose copy the CMS holds (`cardHeadline`). The docs pages and the Library's artifact pages draw cards of their own. The Studio has no description for search engines, so a link to `/studio` shows its tab title and the landing's introduction. The default description in the site settings restates the introduction, and an editor who changes one changes the other. The site settings hold an optional share image, which both routes serve in place of the card they draw. They fetch it from Sanity's CDN for the service that asks, since a visitor's browser never does. The editor writes its alternative text, which every page names with it, and a service that has fetched the image can keep it for days.
- **Pages to link to.** An editor picks a link's page of the site, and a hero button's target, from a list in the Studio (`SITE_PAGES` in `src/lib/cms/content.ts`), and the reader refuses a path the list lacks, so a link to a page of the site cannot lead to the 404 page. A list leaves out the Library where a link cannot lead to it. The list holds the pages a menu leads to. A page for one item, such as a source or an artifact, and a path with a query or a fragment are left out, and a test checks that each path names a route under `src/app`.
- **Interface microcopy.** On the Studio, Library, Data, Sources, and Roadmap pages, the headings, introductions, and explanatory text are in Sanity. The Library's search placeholder, filter and column labels, empty states, and its artifact pages' section headings, fact labels, and status lines are in Sanity too, and so are the Roadmap's request bar and the words of its form on each track, and the Data page's suggested searches, their label, and the labels of its two figures. Elsewhere placeholders, empty states, the labels of the tools' controls, and error messages stay in code, since they change with the behaviour they describe.
- **History.** Growth keeps 90 days of a document's history, and the Studio restores a version from it. That is enough for copy. A policy page carries its own last-updated date.
- **Languages.** The site is English only, and so is the schema. A second language adds a language to each document's id, a filter to the query, and one document per language. A rough estimate is three to five days of CMS work, with no rework of what is built, so shaping the schema for it ahead of time saves little. The site's routes and layout for a second language are the larger job.
- **Where images are served from.** Sanity serves images from `cdn.sanity.io`, and a domain of the customer's own is an Enterprise add-on. A page that links there makes the visitor's browser call a third party, which the copy never does. A route of the site, `/cms-images/<file>`, fetches each image from Sanity's CDN and serves it from the site's own address. Sanity's CDN cuts and scales the image, so the site's servers do no image work, and the route serves SVG covers as well, which Next's image optimiser refuses. It serves the project and dataset the site reads, and an image only as the readers ask for one, a part of a raster image no wider than that part or an SVG as uploaded. The datasets are public, so the same images are open on Sanity's CDN, and the route exposes nothing more. An address names its image's hash and its cut, so each answer may be kept for a year, by Cloudflare and by the browser. An SVG is served with a policy that runs no script. A page load that makes no request to `cdn.sanity.io` checks it ([Test plan][]).
- **Legal links.** An editor can change and remove the links in the footer's bottom row, the link to the privacy policy included, down to one link. A link that must always show moves into the component, as "Privacy settings" is.
- **The Sanity project's settings.** Sanity has no first-party Terraform provider. An Administrator adds the CORS origins with `scripts/sanity-cors.sh <project id>` ([Settings and secrets][]).

## Screenshots

### The home page, region by region

Green regions are edited in the spike. Blue regions join in the full build. Red regions stay in code or come from data. An editor changes the words and links inside a region, and cannot add, remove, or move one.

![The home page with each region outlined as edited in the spike, edited in the full build, or left in code](cms/home-editable.jpg)

The map marks the suggested searches under the prompt red, and the labels of the counts below it. They are in Sanity, as the Data page's `suggestions` and `stats`, and the counts come from the search API.

### The spike

Taken on a local build, signed in to the Studio as an Editor.

|               | Before                           | After                           |
| ------------- | -------------------------------- | ------------------------------- |
| Hero, desktop | ![](cms/before-hero-desktop.jpg) | ![](cms/after-hero-desktop.jpg) |

| The hero module in the Studio  | The edit being made           | The navigation document        | A link being added            |
| ------------------------------ | ----------------------------- | ------------------------------ | ----------------------------- |
| ![](cms/studio-home-field.jpg) | ![](cms/studio-home-edit.jpg) | ![](cms/studio-navigation.jpg) | ![](cms/studio-link-edit.jpg) |

## Reference

### What the build holds

Eleven documents exist once each in the dataset, and the site reads them by fixed id. Each publication is a `publication` document of its own, which an editor adds and deletes.

| Document           | Holds                                                                                                                                                                                                                                                                                                        | Where it shows                                                                                                                                                                                                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `homePage`         | A `hero` module (headline as desktop lines and phone lines, introduction, button label and target, and credit line) and an `seo` module (page title and description)                                                                                                                                         | The hero and the metadata of `/`                                                                                                                                                                                                                                                   |
| `aboutPage`        | A `hero` module (headline and button), five numbered sections (heading, an optional standfirst, and paragraphs with links), three figures (figure, text, and a source with its publisher, link, and day), three audience cards (heading as lines, and text), and an `seo` module                             | `/about`. The layout numbers the sections, figures, and cards, and sets them out                                                                                                                                                                                                   |
| `aiPolicyPage`     | Heading, the day the policy last changed, the policy as headings, paragraphs, and bulleted items with bold, links, and the contact email, and an `seo` module                                                                                                                                                | `/ai-policy`, with the contact email of the settings written in where the policy places it                                                                                                                                                                                         |
| `publicationsPage` | Heading, the sentence under it, and an `seo` module                                                                                                                                                                                                                                                          | `/about/publications` above its list                                                                                                                                                                                                                                               |
| `studioPage`       | The browser tab's title, eyebrow, heading, introduction, the pool of 3 to 20 example prompts, and the message a guest reads once the free prompts are spent, with `{count}` where the site writes the number in                                                                                              | `/studio` and `/studio/<id>`, and the title, description, and card of a link to them. Each visit shows 3 prompts drawn at random on the server. The number of free prompts stays in the code (`GUEST_PROMPTS`), so the reader refuses a message with a digit                       |
| `dataPage`         | Heading, the sentence under it, an `seo` module, the searches suggested under its prompt and the home page's with their label, and the labels of the two figures beside both prompts                                                                                                                         | `/data` beside the figures under the search box, and its metadata, and the home page's Download a Dataset section. The figures and the examples a search answer offers come from the search catalogue                                                                              |
| `sourcesPage`      | Heading, the sentence under it, and an `seo` module                                                                                                                                                                                                                                                          | `/data/sources` above the sources, and its metadata. The sources, their descriptions, and their counts come from the data                                                                                                                                                          |
| `roadmapPage`      | Heading, the sentence under it, an `seo` module, and the request form: the bar's heading and button, the email placeholder, the send button, the thanks, and for each track the bar's text, the dialog's title, its question, and the field's placeholder                                                    | `/data/roadmap` above the tracks, the request bar over the upcoming items and its dialog, and the page's metadata. The releases come from the docs corpus, a release's permalink takes its title and description from its release, and the requests people send go to the DFO team |
| `libraryPage`      | Heading, the sentence under it, an `seo` module, the search placeholder, the filters' label and names, the column headings, the two empty states, an artifact page's section headings and fact labels, and its two status lines, the snapshot's with `{date}` where the site writes the day it was published | `/library` and each artifact page, to admins while the Library is in preview and to everyone once it is open. The artifacts and their text come from the Library's own tables                                                                                                      |
| `navigation`       | Groups of links (label, address, shown in the header or the footer only), the header buttons, and the legal links                                                                                                                                                                                            | The header menus and buttons, the footer columns and bottom row                                                                                                                                                                                                                    |
| `siteSettings`     | Funder statement with links, contact email, contact heading, contact button label, an `seo` module (the default title and description), and an optional share image with its alternative text                                                                                                                | The footer, the contact address on `/ai-policy`, the title and description of a page that sets none of its own, and the image a link to a page without its own shows                                                                                                               |
| `publication`      | Title, authors, the day it came out, summary, cover, report address, and order, one document per publication                                                                                                                                                                                                 | The rows of `/about/publications`, in their order. The cover is optional in the reader until both datasets hold the covers                                                                                                                                                         |

The code:

- `src/lib/cms/content.ts` holds the limits, the query, and one reader per document (`readDocument`), which returns the document's copy or refuses the whole document, naming the first field that fails and why. Each module has one reader (`hero`, `seo`), and so has each collection (`readItem`). An image field's reader (`readImage`) cuts or scales the upload to its box. `src/lib/cms/test/fixtures/copy.ndjson` is the copy file: a version of each document that passes.
- `src/lib/cms/copy.ts` holds the copy in memory (`createCmsCopy`): for each document, the last version that passed and its `_rev`. A render that finds the copy older than 60 seconds starts one read, with a 3 s timeout, which renders that start meanwhile share. The read goes through `node:https`, because it starts inside the render that finds the copy due, and Next's `fetch` turns a prerender or a background revalidation dynamic for a request it may not cache.
- `src/lib/cms/setting.ts` says where the copy comes from: Sanity when `SANITY_PROJECT_ID` is set, else the copy file `CMS_COPY_FILE` names, else nowhere.
- `pnpm build` runs `scripts/cms-snapshot.ts` before `next build`. It writes `.cms-snapshot/copy.ndjson` from Sanity or the copy file (`snapshotOf` in `src/lib/cms/snapshot.ts`), each document as read with its `_rev`, and fails with no setting, on a failed read, and on a document that is missing or refused, and when no publication passes. A refused publication is left out and logged, as the site leaves out one it holds no passing version of. The image carries the snapshot beside `server.js`, and the deploy passes `SANITY_PROJECT_ID` and `SANITY_DATASET` as build args.
- `src/lib/cms/loader.ts` keeps one copy per process on `globalThis`, started from the copy file `CMS_COPY_FILE` names while no project is set, else from the snapshot, and hands pages a `SiteCopy` (`loadSiteCopy`). `next build` renders from the snapshot and asks Sanity nothing.
- `src/app/layout.tsx` sets a revalidate period of 60 seconds, so every prerendered page renders again from the copy in memory at most once a minute while it is visited.
- `SiteHeader` and `SiteFooter` are server components that load the copy and pass it to `Header` and `Footer`. An editor adds, removes, reorders, and relabels links and sets where each leads: a page of the site picked from a list, another website, or the contact email. A link to the Library, as a path or as a full address on the site's host, shows in a group only. `CmsLink` draws every such link with router prefetch off, since `/data`, `/data/sources`, `/studio`, and the docs pages render on each request.
- Three things stay in the components. A group marked as documentation lists the docs areas and the action row of `src/lib/docs/nav.ts`. A link to `/library` is read only inside a group, and shows only in the footer while `LIBRARY_ENABLED` is on. "Privacy settings" is a button of the consent banner.
- `src/lib/cms/copy.ts` reads each publication on its own. One that is refused keeps its last version that passed, or stays off the site until one passes, and one deleted or unpublished leaves the site at the next read. A read that leaves fewer publications passing than a build needs keeps them as they were, refused.
- `cms/` is the Studio. `schemaTypes/` holds the eleven documents, the publications, the image field (`image.ts`), and the field of paragraphs with links (`paragraphs.ts`), and `schemaTypes/modules/` the modules. The structure lists the eleven documents, which it offers no way to create, duplicate, or delete, and the publications, which an editor adds and deletes.
- `scripts/cms-copy.ts` writes the copy file from a dataset, and `sanity dataset import` seeds a dataset from it. The copy file holds no image, since an image's asset lives in its own dataset, so it leaves out the share image and the publications' covers. A publication without a cover keeps the cover's place, filled with a plain colour. The two covers of the copy file's publications are in `cms/seed/`, for an editor to upload after the copy file seeds a dataset.
- `db/example-export.ts` records the example prompts production offers in BigQuery for analytics. It reads the pool from the Studio page as the site does, from Sanity when the Job has `SANITY_PROJECT_ID`, else from the snapshot in the image (`offeredPrompts`).

### What the full build changes

| Part                       | Spike                                                          | Full build                                                                                       |
| -------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Copy when a check fails    | The field's default from the code                              | The last version of the document that passed                                                     |
| Copy before the first read | The built-in defaults                                          | The snapshot in the image, and a read in `register()` before traffic                             |
| Refresh                    | Webhook, `unstable_cache` with the `cms` tag, and `expireTime` | A read at most once a minute, started by a render, and a revalidate period of 60 s on the layout |
| Talking to Sanity          | `loader.ts` and `webhook.ts`                                   | `src/lib/cms/`, whose `loader.ts` gives the pages a `SiteCopy`, and `/cms-images` for images     |
| CI and local copy          | The defaults in `content.ts`                                   | `CMS_COPY_FILE`, the copy file in the repository                                                 |
| Seeding a dataset          | `scripts/cms-seed.ts` prints the defaults                      | `sanity dataset import` of the copy file                                                         |
| Status                     | None                                                           | `GET /api/cms/copy`                                                                              |
| Images                     | None                                                           | Image fields cut to their box around the hotspot, served from the site's address (`/cms-images`) |
| Preview                    | None                                                           | Draft mode and the Presentation tool                                                             |

`content.ts` keeps the limits, the address checks, and the readers, which refuse a document in place of falling back.

### Request flow

[Who talks to what][] draws the parts.

- **What.** One GROQ query returns every document the site reads, with `perspective=published`. Each document goes through its reader, and a document that passes replaces its earlier version in memory.
- **When.** Once in `pnpm build`, once in `register()` at startup, and then when a render or a call to `GET /api/cms/copy` finds the copy older than 60 seconds. One read runs at a time on an instance, with a 3-second timeout, or 8 seconds at startup.
- **Pages.** A page renders from the copy in memory with no request to Sanity. A prerendered page renders again once a minute while it is visited.
- **Which host.** The read goes to the live API (`<project>.api.sanity.io`), which answers with the document as last published.

### How fresh the site is

The bounds follow from the two 60-second periods, one for the copy and one for the page. They were measured on the standalone server of a production build, on one machine, with `/` visited every 5 seconds and the headline published through Sanity's API. The dev deployment repeats them with Cloud Run's CPU throttled between requests ([Acceptance tests][]).

- **A page that is visited.** A publish reaches an instance at its next read, and a prerendered page starts that read at its refresh. The refresh that starts the read renders from the copy as it was, since the read has not ended, so the page shows the publish at the refresh after it, a minute later. A publish shows within about two minutes, and four publishes at random moments showed on `/` after 95, 105, 95, and 126 seconds.
- **A page after a quiet spell.** The first request is served the page as it was, and starts both the read and the page's render, which uses the copy as it was. The new copy shows at the page's next refresh a minute later. After 3 minutes with no request, a publish showed on `/` 65 seconds after the first visit.
- **A new instance.** `register()` reads Sanity before the first request, so a new instance renders from the current copy. The read at startup took 0.3 seconds, and the server answered 1.1 seconds after it started. A prerendered page serves the render from the build until that render is 60 seconds old by its file's time, then renders from the copy in memory, and the next visit gets that render. One whose read fails at startup serves its snapshot until a later read succeeds.
- **Sanity unreachable.** A read that gets no answer gives up after its timeout, and pages answer as fast as before, in 9 to 74 milliseconds while Sanity was unreachable. A server started while Sanity was unreachable answered after 9.5 seconds, the 8 seconds of the startup read included, and served its snapshot. Once Sanity answers again, a publish made during the outage shows after the next read, which can come 60 seconds after the last failed one, and two refreshes of the page, so within about three minutes. One showed on `/` after 156 seconds.
- **A refused document.** The page keeps the last version that passed, each read logs `cms_copy_refused` again, once a minute while the page is visited, and `GET /api/cms/copy` answers 503 naming the field. A version that passes, published after it, showed on `/` within 85 seconds, and the status route answered 200.
- **Several instances.** Each instance reads on its own, so two instances can serve different versions for up to a minute.
- **A draft.** The site reads published documents outside preview, and the public API returns no drafts, so a draft never reaches a visitor.
- **An open tab.** The header and footer are a shared layout that a client-side navigation does not fetch again, so a visitor with an open tab can see the old menus until a reload.
- **A cache in front.** Cloudflare caches no HTML for the site, so it adds nothing to the bounds.

### When a read fails or a check refuses

| Situation                                                                             | What the visitor sees                                                                                                 |
| ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| No project id, and an image built from the copy file                                  | The copy file's copy, without its images, since `/cms-images` has no project to fetch them from. No request is made.  |
| No project id, no copy file, and no snapshot                                          | Nothing. `next build` fails, and a server refuses to start.                                                           |
| Sanity does not answer, or answers an error, at startup                               | The snapshot in the image, until a read succeeds. With no answer, the instance starts 8 seconds later.                |
| Sanity does not answer, or answers an error, later                                    | The last copy the instance read. The next render after 60 seconds starts another read.                                |
| A document is missing, or a field is missing or malformed                             | That document's last version that passed. `cms_copy_refused` names the field.                                         |
| A field is past its limit, or an address is not allowed                               | That document's last version that passed. `cms_copy_refused` names the field.                                         |
| An image is missing, of a format its field does not take, or smaller than its box     | That document's last version that passed. `cms_copy_refused` names the field.                                         |
| Sanity's CDN does not answer for an image                                             | The page with the image's alternative text in its place. `/cms-images` answers 502.                                   |
| More than two groups are marked for the header, or one holds no link the header shows | The navigation's last version that passed. The Studio holds the publish back, and `cms_copy_refused` names the field. |
| Fewer publications pass than a build needs, which is one                              | The publications as they were. `cms_copy_refused` names `publication`, and a build fails until one passes.            |
| Sanity answers with none of the site's documents, as a private dataset does           | The last copy the instance read, as for a read that fails.                                                            |
| Sanity does not answer, or refuses a document, in the build                           | The build fails.                                                                                                      |

A read that fails logs one `cms_copy_read_failed` line at WARNING. An address that is not allowed is one that is not an `https` address or a page of `SITE_PAGES`; a hero button that leads away from the site or to an anchor its page does not hold; or a link to the Library outside a menu group.

### Content model

One singleton per page, made of modules, and collections for repeated items.

| Type                                                                                                                               | Kind       | Holds                                                                           |
| ---------------------------------------------------------------------------------------------------------------------------------- | ---------- | ------------------------------------------------------------------------------- |
| `siteSettings`                                                                                                                     | Singleton  | Default SEO, funder statement, contact email and block, and default share image |
| `navigation`                                                                                                                       | Singleton  | The groups of links, the header buttons, and the legal links                    |
| `homePage`, `aboutPage`, `aiPolicyPage`, `publicationsPage`, `studioPage`, `libraryPage`, `dataPage`, `sourcesPage`, `roadmapPage` | Singleton  | That page's modules, and for `aiPolicyPage` its last-updated date               |
| `hero`, `seo`, and one per kind of section the inventory repeats                                                                   | Module     | A section's headings, body copy, button labels, and images                      |
| `publication`                                                                                                                      | Collection | Title, authors as text, date, summary, cover, report link, and order            |

- **Modules are settled against the inventory.** A section that two pages share becomes a module. A section only one page has stays a group of fields on that page's document.
- **Menus are content, and flags are code.** Editors own the links, their order, and their addresses. Feature flags (`LIBRARY_ENABLED`), the Docs menu, which comes from `src/lib/docs/nav.ts`, and prefetch rules stay in the components.
- **One home for a value.** The contact email is one field. The contact button, any link of kind "contact email", and the AI policy page read it. The header and the footer read the same groups, so a label is edited once.
- **Rich text is narrowed to what the page sets.** The funder statement and the About sections are paragraphs with links. The AI policy adds headings, bulleted items, bold, and the contact email, which the editor inserts as an object and the site writes in. Each reader narrows its blocks to runs of text, the AI policy's refuses a block style or list its page does not draw, and `CmsText` draws the runs, with a line break the editor sets.
- **A figure names its source.** Each figure on About carries its publisher, a link to the data, and the day the data describes, shown under its text. The Studio warns on a figure without them, and the reader takes one, until both datasets hold them.
- **Source and publisher details come from the API.** The site has no collection of people, publishers, or source descriptions.

### Roles

| Persona          | Sanity role   | Plan that has it | Tested                                                                                                                                       |
| ---------------- | ------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Developer, Admin | Administrator | Free and Growth  | Created the project and the datasets, invited a member, and imported the seed.                                                               |
| Editor           | Editor        | Growth           | Edited and published text, labels, links, and the contact address. Refused (401) the project's tokens, webhooks, CORS origins, and datasets. |

Each Administrator and Editor is a seat, and a Viewer is free.

An Editor cannot change the schema in the Studio. The schema is code in `cms/`, and the Studio offers no control for it.

### Settings and secrets

| Name                        | Where                                | Secret | Value                                                                                                                                                                      |
| --------------------------- | ------------------------------------ | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SANITY_PROJECT_ID`         | Site: Cloud Run, image build, local  | No     | The project's id. Unset, the build reads `CMS_COPY_FILE` and the server serves its snapshot.                                                                               |
| `SANITY_DATASET`            | Site: Cloud Run, image build, local  | No     | `development` or `production`. Defaults to `production`.                                                                                                                   |
| `CMS_COPY_FILE`             | Site: CI, local                      | No     | The copy file, `src/lib/cms/test/fixtures/copy.ndjson`. The build snapshots it while `SANITY_PROJECT_ID` is unset, and a server set with it and no project starts from it. |
| `SANITY_READ_TOKEN`         | Site: Cloud Run, local, with preview | Yes    | A Viewer token that checks the Presentation tool's secret and reads drafts in draft mode. Unset, the site turns no draft mode on.                                          |
| `SANITY_STUDIO_PROJECT_ID`  | Studio: local, CI build              | No     | The project's id. Built into the Studio's JavaScript.                                                                                                                      |
| `SANITY_STUDIO_DATASET`     | Studio: local, CI build              | No     | The dataset the Studio edits, `production` or `development`, one per Studio build.                                                                                         |
| `SANITY_STUDIO_APP_ID`      | GitHub environment, Studio deploy    | No     | The app id of the Studio deployment to update, one per Studio.                                                                                                             |
| `SANITY_AUTH_TOKEN`         | GitHub environment, Studio deploy    | Yes    | A token with the Deploy Studio role, read by `sanity deploy`.                                                                                                              |
| `SANITY_STUDIO_PREVIEW_URL` | Studio: local, GitHub environment    | No     | The site the Presentation tool shows, such as `https://developmentfinance.org`. Unset, the Studio has no Presentation tool.                                                |

The site reads its variables on the server, and none is exposed to the browser. The site holds no token that can write to Sanity.

Sanity itself holds the project id, two datasets, two Studio deployments, and the CORS origins. Sanity allows the address of a Studio that `sanity deploy` registered, so the origins are the other addresses the Studio runs from, `http://localhost:3333` for local work. Sanity has no first-party Terraform provider, so an Administrator signed in to the Sanity CLI adds them with `scripts/sanity-cors.sh <project id>`, which leaves the project's other origins as they are.

### Rollout and rollback

These steps run once for each environment, before the CMS merges into that environment's branch: the dev environment before `dev`, and production before the release to `main`. A step marked "to confirm" rests on a setting this repository cannot show.

1. **Seed the dataset.** Dev reads the `development` dataset and production the `production` dataset, both public, since the site, the build, and the export Job read them without a token. From `cms/`, with `SANITY_STUDIO_PROJECT_ID` and `SANITY_STUDIO_DATASET` set for the dataset, run `pnpm exec sanity dataset import ../src/lib/cms/test/fixtures/copy.ndjson --dataset <dataset> --missing`, which writes each document the dataset lacks and leaves the others as they are. The `production` dataset holds the two publications under ids of its own, so there the import takes the copy file without its publications (`grep -v '"_type":"publication"'`), which it would otherwise add beside them. Each holds the fields the schema defines and, beside them, the same summary, authors, date, and link under fields it does not define (`abstract`, `byline`, `publishedAt`, `reportUrl`, and `slug`), which the Studio lists as unknown and an editor can remove.
2. **Check the dataset passes.** From `cms/`, with the same variables as step 1, run `pnpm exec sanity documents validate -y --level error`, which checks every document against the Studio's rules and exits 1 on any error. A document with an error cannot be published in the Studio. From the repository root, run `SANITY_PROJECT_ID=<id> SANITY_DATASET=<dataset> node scripts/cms-snapshot.ts`. It exits 1 and names the first page document that is missing or refused, and warns of each publication it leaves out as refused. `--missing` leaves a document that exists unchanged, so this step catches one written before a field became required, such as site settings without their default title and description, or a Data page without its suggested searches and figure labels. From `cms/`, with the same variables as step 1, `pnpm exec sanity exec scripts/fill.ts --with-user-token -- ../src/lib/cms/test/fixtures/copy.ndjson` lists each field a document or its draft lacks against the copy file as `<id>.<path>`. Naming the refused fields after the file, followed by `--write`, sets them from the copy file on the published document and its draft, so they reach the site at its next read, and leaves every field the document holds as it is. An empty optional field, such as the hero's phone lines, has a meaning of its own, so the list is a guide and only the refused fields are named. An editor fixes the rest in the Studio, and both checks are repeated until they report no error and the snapshot no warning.
3. **Fill the covers.** In the Studio, upload the covers in `cms/seed/` to a publication that has none. Keep at least one publication published, since a build with none fails.
4. **GitHub environments.** infra sets `SANITY_PROJECT_ID` and `SANITY_DATASET` as variables of the `dev` environment (`development`) and of the `production` environment (`production`). The deploy refuses to start without them, and the image build reads the copy with them. They are not secret.
5. **Cloud Run.** infra sets the same two variables on the website service of each environment, and on the export Job `dfo-prod-website-export` in production. `SANITY_DATASET` is set explicitly, since unset it reads `production`. `CMS_COPY_FILE` stays unset, since the image holds no copy file. For preview, infra also sets the secret `SANITY_READ_TOKEN` on the website service, a token with the Viewer role that an Administrator creates in the project's API settings, one for the project, which reads both datasets.
6. **Monitoring.** infra adds an uptime check on `GET /api/cms/copy` that expects 200 and alerts after several failures in a row, since one slow read answers 503 for up to a minute, and a log alert on `cms_copy_refused`.
7. **Cloudflare.** Nothing to add. `/cms-images` answers `public, max-age=31536000, immutable` for each crop, so the zone keys its cache on the query string, as Cloudflare's Standard caching level does (to confirm for each zone). `/api/cms/copy` answers `no-store`.
8. **The Studio.** An Administrator makes the environment's first Studio deploy by hand, from `cms/` of the branch that brings the CMS, running `pnpm exec sanity deploy` with `SANITY_STUDIO_PROJECT_ID` and `SANITY_STUDIO_DATASET` set for the environment. It asks for a hostname and prints an app id. The app id goes in the variable `SANITY_STUDIO_APP_ID` of the GitHub environment, and a token with the Deploy Studio role in its secret `SANITY_AUTH_TOKEN` (`deploy/README.md`). From then on each deploy of the environment ends with a `studio` job that deploys its Studio (`build-migrate-deploy.yml`), and that job fails without either value, after the site has deployed. Sanity allows the Studio's own address, and `scripts/sanity-cors.sh <project id>` adds `http://localhost:3333` for local work. For preview, the variable `SANITY_STUDIO_PREVIEW_URL` of the GitHub environment holds the address of the environment's site, and the next deploy builds the Studio with the Presentation tool.
9. **The prototypes app.** `prototypes/app/layout.tsx` on the `prototypes` branch renders `Header` and `Footer` without the copy they take, so its build fails once `dev` with the CMS merges into it. It passes them the copy before that merge.
10. **Merge and check.** After the deploy, the build log shows `cms: wrote .cms-snapshot/copy.ndjson from the <dataset> dataset`, and `/api/cms/copy` answers 200 with `"source":"sanity"` and an empty `refused`. Run the [Acceptance tests][] on the dev site, and the first two on production.
11. **Editors.** Invite the editors with the Editor role and give them the production Studio's address and `docs/editing.md`. The project moves to Growth before its trial ends ([Requests to ONE Data][] 1).

A schema change merges on the site first, with the new field optional in the reader, and the Studio of that environment is deployed after it. Before it merges, `pnpm exec sanity documents validate -y --level error --dataset <dataset>` from `cms/` on its branch reports no error for `development` and for `production`, and `scripts/fill.ts` sets a field it makes required where a document lacks it, so each Studio can publish every document once it deploys. A new document is imported into both datasets from the copy file with `sanity dataset import --missing` before the change that reads it merges, since a build fails on a missing document. The import brings the publications without their covers, which an editor uploads from `cms/seed/`, since the Studio holds back any other edit to a publication without one. `sanity deploy` asks for a hostname on a Studio's first deploy and prints an app id. `cms/sanity.cli.ts` reads it from `SANITY_STUDIO_APP_ID` as `deployment.appId`, so each Studio's later deploys name their own. CI's `cms` job typechecks the Studio, validates its schema, and builds it, as `just cms` does, and each deploy of an environment deploys its Studio after the site.

Rolling back a release is redeploying the previous Cloud Run revision, which serves the snapshot in its image and reads Sanity as before. Removing `SANITY_PROJECT_ID` from the service stops every read of Sanity, and the next revision serves its snapshot with its images missing, since `/cms-images` fetches them from Sanity's CDN with that project. A deploy builds its snapshot from Sanity, so while Sanity does not answer or refuses a document, a deploy fails and the running revision keeps serving. A bad edit is rolled back in the Studio, which keeps each document's versions for 90 days on Growth.

### Test plan

The build passes `just check`, which runs the tests in `src/lib/cms/test` and `cms/scripts/test`, and was checked by hand in the Studio as an Editor and on a production build. The full build is checked as follows.

- **Unit tests.** Each reader refuses a document with a missing, malformed, or over-limit field and with an address that is not allowed, and passes a whole one. The copy in memory starts from the snapshot, takes a document that passes, keeps the last version of one that is refused, keeps the last copy after a failed or timed-out read, shares one read among the requests that find it due, and logs a refusal again at each read.
- **The build.** `pnpm build` with the copy file, with a dataset, with a dataset that refuses a document (fails), and with no answer from Sanity (fails).
- **Startup.** A production build started with Sanity reachable renders Sanity's copy from its first render. One started with Sanity unreachable serves its snapshot, and serves Sanity's copy once a later read succeeds.
- **Freshness.** A publish shows on a visited page within the bounds of [How fresh the site is][], on a production build, where the section's figures come from, and on the dev deployment.
- **The status route.** 200 on a good copy, and 503 after a failed read and while a document is refused.
- **Preview.** A draft shows in the Presentation tool, a click opens its field, and a draft over a limit shows the published version with a note.
- **On the dev deployment.** A start from zero, several instances, and reads with Cloud Run's CPU throttled between requests ([Requests to ONE Data][] 6).
- **Roles.** An Editor publishes copy and is refused the project's settings.
- **Images.** A cover cropped around its hotspot, and a page load that makes no request to `cdn.sanity.io`.

### Acceptance tests

Several instances, a start from zero, Cloud Run's CPU throttled between requests, and Cloudflare in front exist on a deployment only, so these tests run on the dev site once the branch merges into `dev`, and the first two again on production after the release.

The dev service needs the following from ONE Data, kept in place for as long as the site reads Sanity, so that each later change to the CMS can be tested the same way:

- `SANITY_PROJECT_ID` and `SANITY_DATASET=development` on the dev Cloud Run service and in the dev GitHub environment.
- The `development` dataset seeded from the copy file, and an account with the Editor role in the development Studio for whoever runs the tests. Test 4 also needs an Administrator, who writes a document through Sanity's API.
- A maximum of at least two instances, and a way to run two at once for test 6, such as a minimum of two for the duration of the test.
- Read access to the dev service's logs, where the `cms_copy_*` lines are, and to its revisions. Otherwise the maintainers run the tests and report the results.
- Cloudflare rules for the dev host that cache no HTML and no RSC payload, as for production.

The tests:

- [ ] **No HTML at the edge.** Two requests for `/about` a few seconds apart both answer with a `cf-cache-status` of `DYNAMIC` or `BYPASS`. A `MISS` followed by a `HIT` fails.
- [ ] **No RSC payload at the edge.** The same for the payload a client-side navigation fetches: `/about?_rsc=1` with the header `RSC: 1`.
- [ ] **A publish shows.** An edit to the hero's headline published in the development Studio shows on `/` within about two minutes while the site is visited. Each instance logs one `cms_copy_loaded` line naming `homePage`.
- [ ] **A refused document.** An Administrator writes a `homePage` with a headline over its limit through Sanity's API, which the Studio would refuse. The site keeps the last version that passed, and each read logs `cms_copy_refused` at ERROR naming `hero.lines[0]` and `too-long`, until a version that passes is published.
- [ ] **A quiet spell.** With no requests for over a minute, publish an edit, then open a docs page twice. The first request is answered with the copy from before the publish and logs `cms_copy_loaded`, and the second shows the edit in the footer or the header.
- [ ] **Several instances.** With two or more instances running, each logs `cms_copy_loaded` for a publish, and each serves the edit within two minutes.
- [ ] **The status route.** `GET /api/cms/copy` answers 200 on each instance of the dev service.
- [ ] **A start without Sanity.** A dev revision started with Sanity unreachable serves its snapshot, then Sanity's copy once a read succeeds.

```sh
# The first two tests, where <host> is the site's host
curl -sI https://<host>/about | grep -i cf-cache-status
curl -sI -H 'RSC: 1' 'https://<host>/about?_rsc=1' | grep -i cf-cache-status
```

### Run it locally

`docs/development.md` ("The CMS") has the steps that run the Studio and the site with the CMS on. What can be checked on one machine:

- `node --test src/lib/cms/test/*.test.ts` covers the readers' refusals, the copy file, and the copy in memory: the 60-second interval, one read shared by the requests that find it due, the timeout, a failed read, a refused document, and the status route's answers.
- `node scripts/cms-copy.ts <id> development` writes the copy file from the dataset and stops on a document that fails its reader.
- With the site running, `curl -i localhost:3000/api/cms/copy` answers 200 with `"source":"sanity"`, and 503 with the document, field, and reason while a published document is refused.
- With the site running, the server logs `cms_copy_loaded` for the eleven documents and the copy file's publications at startup, since the copy file carries no revisions. An edit published in the Studio shows on the second request made more than a minute after the last read, since `next dev` renders every page on each request.
- Without `SANITY_PROJECT_ID`, `just dev` serves the copy file and logs no `cms_copy_*` line, and a production build serves its snapshot.
- The standalone server of a production build (`node .next/standalone/server.js`, set up as `AGENTS.md` describes, without `CMS_COPY_FILE`) started with `SANITY_DATASET` set to a dataset that does not exist logs `cms_copy_read_failed` at startup and serves its snapshot. With `.next/standalone/.cms-snapshot/copy.ndjson` removed, it answers every request with 500 and logs an error naming the missing file.
- The same standalone server started with `SANITY_PROJECT_ID` and a test dataset shows the bounds of [How fresh the site is][]. Request `/` every few seconds, write an edit to the headline with `pnpm exec sanity documents create --replace <file>` from `cms/`, and note when it shows.
- `pnpm build` with neither `SANITY_PROJECT_ID` nor `CMS_COPY_FILE` fails before `next build` starts, and with `SANITY_PROJECT_ID` it writes the dataset's documents to `.cms-snapshot/copy.ndjson`.

[At a glance]: #at-a-glance
[Who talks to what]: #who-talks-to-what
[Proposed approach]: #proposed-approach
[Settled by Ode]: #settled-by-ode
[Requests to ONE Data]: #requests-to-one-data
[Screenshots]: #screenshots
[The home page, region by region]: #the-home-page-region-by-region
[Reference]: #reference
[What the build holds]: #what-the-build-holds
[What the full build changes]: #what-the-full-build-changes
[Request flow]: #request-flow
[How fresh the site is]: #how-fresh-the-site-is
[When a read fails or a check refuses]: #when-a-read-fails-or-a-check-refuses
[Content model]: #content-model
[Roles]: #roles
[Settings and secrets]: #settings-and-secrets
[Rollout and rollback]: #rollout-and-rollback
[Test plan]: #test-plan
[Acceptance tests]: #acceptance-tests
[Run it locally]: #run-it-locally
[Preview before publish]: #10-preview-before-publish-through-the-presentation-tool
