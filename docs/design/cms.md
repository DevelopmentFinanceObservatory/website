# Editable site copy with Sanity

Staff at ONE Data edit the site's static text in Sanity and see the change on the site without a developer and without a deploy. A working spike covers the home page's hero and metadata, the header and footer menus, and the footer's statement and contact copy. It runs locally against the `development` dataset of ONE Data's Sanity project, and it is not deployed.

This document opens with the design at a glance, the approach proposed for the full content inventory, the three questions that need ONE Data's answer, and what ONE Data needs to provide. The choices and risks Ode settles itself follow them. How the spike works follows under [Reference][].

## Contents

- [At a glance][]
- [Proposed approach][]
- [Questions for ONE Data][]
- [Requests to ONE Data][]
- [Settled by Ode][]
- [Screenshots][]
- [Reference][]
    - [What the spike builds][]
    - [Request flow][]
    - [How fresh the site is][]
    - [When Sanity does not answer][]
    - [Content model][]
    - [Roles][]
    - [Settings and secrets][]
    - [Rollout and rollback][]
    - [Test plan][]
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
    cloudflare["Cloudflare<br/>caches no HTML, as proposed"]
    subgraph instance ["The site, on each Cloud Run instance"]
        hook["POST /api/cms/revalidate"]
        pages[("Rendered pages<br/>fresh 60 s, served to 120 s")]
        read[("Copy read<br/>cached 60 s")]
        builtin["Built-in copy<br/>in the code"]
    end
    editor -->|edits and publishes| studio
    studio -->|writes| lake
    lake -.->|"webhook on publish, signed"| cloudflare
    visitor -->|asks for a page| cloudflare
    cloudflare --> hook
    cloudflare --> pages
    hook -->|expires| pages
    hook -->|expires| read
    pages -->|a render reads| read
    read -->|one GROQ query| lake
    builtin -.->|"a field Sanity lacks, or no answer"| pages
```

Sanity's dataset is the source of truth for the copy. Everything on the site's side is a copy of it with a stated lifetime: the read each instance caches for 60 seconds, the pages it renders from that read, and the built-in copy in the code, which shows for a field Sanity does not hold and when Sanity does not answer. The visitor's browser talks to the site only, and Sanity's webhook reaches the site at its public address. The Studio is hosted by Sanity and talks to Sanity from the editor's browser, so the site serves none of it.

### The life of a change

```mermaid
flowchart TB
    subgraph code ["A new field or page, made by a developer"]
        direction TB
        pr["Pull request into dev<br/>schema, reader, and default"] --> dev["Dev site and development Studio<br/>on the development dataset"]
        dev --> release["Release pull request into main"]
        release --> prod["Production site and production Studio"]
        prod --> fill["Editors fill the new field<br/>as a change to the copy,<br/>and its default shows until then"]
    end
    subgraph copy ["A change to the copy, made by an editor"]
        direction TB
        edit["Edit a document<br/>in the production Studio"] --> draft["Draft<br/>shown in the Studio only,<br/>shared by the document's editors"]
        draft --> publish["Publish that document"]
        publish --> live["Live on the site<br/>next request with the webhook,<br/>three minutes at most without"]
        live -.->|a mistake| restore["Restore an earlier version<br/>in the Studio, kept 90 days"]
    end
```

- **Copy goes live one document at a time.** Publishing `homePage` publishes that document and nothing else. There is no release step and no deploy, and nothing moves from `development` to `production`, since `development` holds test content for developers.
- **Editors of one document share its draft.** Two editors in a document see each other's edits as they type, and Publish sends the whole draft, the other editor's unfinished edits included. `navigation` holds every menu, so two people changing menus at the same time share one draft.
- **What can be edited is code.** A new field, module, or page type follows the site's own path from `dev` to `main`, and its default shows until an editor fills it.
- **Sanity's own bundling is left alone.** The Studio also offers releases, which publish the drafts of several documents together, and scheduled publishing. The design does not depend on either. A document published that way reaches the site as any other does, through the webhook.

## Proposed approach

Ten decisions carry the design. Each states what is proposed, why, and what it costs or rules out, so that an objection can land before the full build starts.

### 1. Sanity holds copy, and the pages stay in code

Editors change text, labels, links, and, in the full build, images. Each page of the site is a hand-built route, so an editor cannot create a page or move a section. Counts, source lists, example chips, and Library artifacts come from the APIs and the database. [The home page, region by region][] shows what this means on one page.

This rules out a page builder, where editors compose pages from blocks. [Questions for ONE Data][] 1 asks ONE Data to confirm that.

### 2. One document per page, made of reusable modules

A page is a singleton, which is one document with a fixed id that the Studio cannot create, duplicate, or delete. Its fields are modules, apart from a section only that page has, which stays a group of fields on the document. A module is an object type defined once in the Studio's schema, with one reader function on the site, and any page document can hold it.

The spike has two modules, `hero` and `seo`, and `homePage` holds one of each. The About page draws the same `Hero` component, so an `aboutPage` would hold the same `hero` module over its own defaults. The module is shaped for the home page in the spike. It requires an introduction and a credit line, and its limits are measured on the home hero. The About hero shows three lines with no introduction and no credit, so those two fields become optional and the limits become the page's to set once a second page holds the module.

This rules out one `page` collection with a free list of modules on each page, where an editor could add a page that has no route, or reorder sections whose order the layout fixes. Repeated items, such as publications, are collections (see [Content model][]).

### 3. Every field has a default in the site's code

The default is the copy the site ships with. A field that Sanity does not hold, or holds empty, of the wrong type, or past its limit, shows its default, and the other fields come from Sanity. A list of links follows its own rules, set out under [When Sanity does not answer][]. With no project configured the site makes no request to Sanity.

- A Sanity outage or a half-filled document leaves every page whole.
- A new field can ship before its content exists.
- Rollback is removing one variable from the service.

The cost is that a new field of a module is written in three places (the schema, the reader, and the defaults). A new module, or a field of `navigation` or `siteSettings`, is also written in the query and the seed.

### 4. Limits come from the layout and are checked twice

A field has a length limit where the design has a fixed box. The hero's panel has a fixed height on desktop, so its headline holds two lines of 20 characters and its introduction 240 characters. The Studio states the limit and refuses to publish past it. The site checks again when it reads, since Sanity enforces no schema on a write through its API. The Studio imports the limits and the address checks from the site's own module (`src/lib/cms/content.ts`), so the two agree.

### 5. The server reads Sanity with one query, cached for 60 seconds

Only the server reads Sanity, so the browser makes no request to it. The dataset is public, so the site holds no token. Three rules bound how old the copy on a page can be, and [How fresh the site is][] has the measurements.

- **With the webhook, the next request.** Sanity calls the site on publish, and the instance it reaches expires its cached read and its rendered pages, and expires them again ten seconds later. Next dates a cached page by when it is stored, so a render that read the old copy before the first expiry and stored its page after it would keep the old copy as fresh. The second expiry replaces that page.
- **Without it, three minutes.** The cached read lasts 60 seconds. A prerendered page is fresh for 60 seconds and is served for at most 120 (`expireTime` in `next.config.ts`), and past that it renders before it answers. A page rendered on each request, such as `/data`, reads Sanity again itself when its cached read is older than 120 seconds. An instance the webhook missed therefore shows a publish within three minutes, however long the page went unvisited.
- **A new instance, its first request.** The pages in the image are older than 120 seconds when an instance starts, so each renders with Sanity's copy before its first answer.

The period is 60 seconds because it is the fallback, and a shorter one costs requests. An editor waits on the webhook, which takes effect on the next request. The periodic read is one request per period on each instance, which is 43,200 requests a month for an instance that is busy all month, and each publish adds one read on the instance the webhook reaches. Growth includes 250,000 API requests a month and bills 1 USD for each further 25,000. At 10 seconds, one busy instance would make 259,200.

Three costs come with it.

- Every page under the site header and footer is rendered again at most once a minute on each instance that serves it, with the CMS on or off.
- A page nobody asked for in two minutes renders before it answers, which took 180 to 290 ms locally against 5 to 20 ms from the cache. A render that fails then reaches the visitor as an error, where a younger page is served from the cache.
- `expireTime` applies to every prerendered page of the site that has a revalidate period. Next's guide describes its effect on the `Cache-Control` header alone, so the render before the answer rests on the measurements and is measured again when Next is upgraded.

### 6. The Studio is a folder of this repository, hosted by Sanity

`cms/` is a separate package with its own lockfile, deployed with `sanity deploy` to a `*.sanity.studio` address. A schema change, its reader, and its default go in one pull request. The Studio is a static app that talks to Sanity from the editor's browser, so the site serves none of it.

This rules out two other homes. In its own repository a field takes two pull requests merged in order. As a route inside the site, `/studio` is the DFO Studio and the Studio's lockfile names 472 packages the site does not have.

### 7. One Sanity project, two public datasets, and a Studio for each

`production` serves the live site, and `development` serves the dev deployment and local work. Growth includes two datasets. Each dataset has its own Studio at its own address. The production Studio is built from `main` and the development Studio from `dev`, so a Studio's schema is the one its site reads. A Studio edits one dataset, fixed when it is built, and a Studio on any dataset other than `production` names it in its title. Editors are given the production Studio's address.

Content does not move between the datasets. Editors write in `production`, and a copy from one dataset to the other is an export and an import by an Administrator.

Public means that anyone can read published documents, and that nobody can read drafts or write without signing in. The copy is text the site publishes, so a private dataset would add a read token to guard text that is public.

### 8. Editors hold Sanity's Editor role, on the Growth plan

Growth costs 15 USD per seat per month, and every member other than a Viewer is a seat, Administrators included. The free plan has two roles, Administrator and Viewer, and custom roles need Enterprise. An Editor account edited and published text, labels, links, and the contact address, and was refused the project's tokens, webhooks, CORS origins, and datasets. The control on publishing is the list of people who hold the role. Growth has no approval step beyond the Contributor role, which drafts and cannot publish.

### 9. Preview before publish belongs in the full build

The spike has no preview, so an editor sees a change on the site after publishing it, and the Studio cannot show whether a headline fits the hero. A preview would use Next's draft mode. A secret link from the Studio sets a cookie, and for that browser the site reads drafts with a Viewer token, uncached. It adds one secret (`SANITY_READ_TOKEN`), one route, and Sanity's Presentation tool in the Studio.

### 10. Images start with the publication covers

The spike has no image field, because the home page shows no image an editor would replace.

- **Drawn by code.** The hero's map and grid, the network behind Download a Dataset, the logo, and the wordmark are code and SVG components. They are brand and layout, and they stay in code.
- **Generated from data.** The cards in Create a Canvas are charts the Studio's own card components draw from data (`src/content/home/cards.json`). They are generated, and they stay out of the CMS.
- **Out of the page.** The section that shows what others built holds three case images (`public/images/cases`) and is left out of the home page until there is real work to show.

The site's only editorial images are the two publication covers on `/about/publications`, which are files in `public/`, so the `publication` type in [Content model][] carries the first image field. The case images follow when their section returns.

An image field is drawn in a box of a fixed ratio. The editor marks a hotspot in the Studio, and the site asks Sanity for the image cut to the box around that hotspot, so an upload of another ratio is cropped and the layout does not move. The Studio refuses an image smaller than the box. Sanity serves an SVG as uploaded, so the crop applies to raster uploads, and the site fits an SVG cover into its box itself. Where the image is served from is under [Settled by Ode][].

## Questions for ONE Data

Three questions need ONE Data's answer, and the full build waits for them.

1. **Is changing the copy inside fixed pages enough?** The proposed model keeps pages and their layouts in code, and editors change the words, links, and images inside them ([The home page, region by region][]). An editor who must add a page, or reorder a page's sections, without a developer needs a page builder, which is a larger build.
2. **How many instances does each service run, and does Cloudflare cache the site's HTML?** Both decide how fast a publish shows in production, and only the services' settings answer them. The webhook reaches one instance, and the others follow within three minutes. A page is sent with `Cache-Control: s-maxage=60, stale-while-revalidate=60`. A Cloudflare rule that caches HTML on that header keeps a page for up to two more minutes, and the webhook purges nothing there. The proposal is that Cloudflare does not cache the site's HTML. If it must, the webhook route also purges Cloudflare, which needs a Cloudflare token on the service.
3. **Who edits, and may each of them publish?** The proposal is that everyone who edits holds the Editor role and publishes, so the control is the list of Editors. The alternative is Contributors who draft and one or two Editors who publish. Each of them is a seat.

## Requests to ONE Data

1. **Growth for the Sanity project after its trial.** ONE Data's Sanity project holds the `production` and `development` datasets on a Growth trial, and the Editor role needs Growth. Each Editor and each Administrator is a seat at 15 USD a month, and Viewers are free. The plan's 250,000 API requests a month cover five instances that are busy all month, across both services, and each further 25,000 costs 1 USD.
2. **The editors.** Who edits the site, and which of them publish ([Questions for ONE Data][] 3).
3. **Three settings on each Cloud Run service** through `infra`, which are `SANITY_PROJECT_ID`, `SANITY_DATASET`, and `SANITY_WEBHOOK_SECRET` as a secret.
4. **An address Sanity can reach** for each environment's `/api/cms/revalidate`, or word that the dev service is closed to the internet.
5. **A Sanity deploy token as a CI secret.** The proposal is that CI deploys each Studio when its branch changes. A person with the Administrator role makes each Studio's first deploy, which sets its hostname.
6. **A run on the dev deployment.** Several instances, a start from zero, and Cloudflare in front are untested (see [Test plan][]). Either access to the dev service's logs and settings, or a run of the test plan there by the maintainers.
7. **An answer to [Questions for ONE Data][] 1 to 3** before the full build starts.

## Settled by Ode

These are choices and risks Ode owns. Each states what is proposed and how it is checked. None needs an answer, and an objection to any of them is welcome.

- **How fresh the site is.** [Proposed approach][] 5 states the bounds. They follow from the periods, and the measurements on one local instance agree with them. Several instances, a start from zero, and Cloudflare in front are checked on the dev deployment ([Requests to ONE Data][] 6).
- **Who pays for the 60-second period.** The running service does. An instance renders a page again at most once a minute while the page is visited, and reads Sanity at most once a minute. The build, CI, and the editors bear none of it. The period is also what lets a revision turn the CMS on and off with no rebuild.
- **A missed webhook.** Sanity gives a delivery 30 seconds, retries a failed one twice at 30-second intervals, and then drops it, so a publish made while an instance restarts can go unreported. The periodic refresh covers it within three minutes.
- **Long headlines.** The hero keeps its two-line limit. Its panel has a fixed height on desktop, and a third row of headline is cut off at the top. A hero whose panel grows is a design change outside this work.
- **The link preview.** The tagline is also written in the link-preview image (`src/app/opengraph-image.tsx`) and its alternative text (`SITE_CARD` in `src/lib/site.ts`), and the root layout's default description restates the introduction, all three in code. In the full build they read the hero copy, so that a link preview cannot disagree with the page.
- **Typed paths.** In the spike an editor types the path of an internal link, and a path that names no page leads to the 404 page. The full build offers the site's routes as a list in the Studio.
- **Interface microcopy.** Placeholders, empty states, and error messages in Studio and Get Data stay in code. They change with the behaviour they describe, so they are outside the CMS.
- **History.** Growth keeps 90 days of a document's history, and the Studio restores a version from it. That is enough for copy. The text as first released is the default in the repository, and a policy page carries its own last-updated date.
- **Languages.** The site is English only, and so is the schema. A second language adds a language to each document's id, a filter to the query, and one document per language. A rough estimate is three to five days of CMS work, with no rework of what is built, so shaping the schema for it ahead of time saves little. The site's routes and layout for a second language are the larger job.
- **Where images are served from.** Sanity serves images from `cdn.sanity.io`, and a domain of the customer's own is an Enterprise add-on. A page that links there makes the visitor's browser call a third party, which the copy never does. The proposal is that the site fetches each image on the server and serves it from its own address. The first image field settles the means, a route of the site or Next's image optimiser, and is checked by a page load that makes no request to `cdn.sanity.io`.
- **Legal links.** An editor can change and remove the links in the footer's bottom row, the link to the privacy policy included, down to one link. A link that must always show moves into the component, as "Privacy settings" is.
- **The Sanity project's settings.** Sanity has no first-party Terraform provider. A checked-in script creates the webhook and the CORS origins through Sanity's API, run by an Administrator ([Settings and secrets][]).

## Screenshots

### The home page, region by region

Green regions are edited in the spike. Blue regions join in the full build. Red regions stay in code or come from data. An editor changes the words and links inside a region, and cannot add, remove, or move one.

![The home page with each region outlined as edited in the spike, edited in the full build, or left in code](cms/home-editable.jpg)

### The spike

Taken on a local build, signed in to the Studio as an Editor.

|               | Before                           | After                           |
| ------------- | -------------------------------- | ------------------------------- |
| Hero, desktop | ![](cms/before-hero-desktop.jpg) | ![](cms/after-hero-desktop.jpg) |

| The hero module in the Studio  | The edit being made           | The navigation document        | A link being added            |
| ------------------------------ | ----------------------------- | ------------------------------ | ----------------------------- |
| ![](cms/studio-home-field.jpg) | ![](cms/studio-home-edit.jpg) | ![](cms/studio-navigation.jpg) | ![](cms/studio-link-edit.jpg) |

## Reference

### What the spike builds

Three documents exist once each in the dataset, and the site reads them by fixed id.

| Document       | Holds                                                                                                                                                                | Where it shows                                                  |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `homePage`     | A `hero` module (headline as desktop lines and phone lines, introduction, button label and target, and credit line) and an `seo` module (page title and description) | The hero and the metadata of `/`                                |
| `navigation`   | Groups of links (label, address, shown in the header or the footer only), the header buttons, and the legal links                                                    | The header menus and buttons, the footer columns and bottom row |
| `siteSettings` | Funder statement with links, contact email, contact heading, and contact button label                                                                                | The footer, and the contact address on `/ai-policy`             |

The code:

- `src/lib/cms/content.ts` holds the defaults, the limits, the query, and `parseSiteCopy`, which narrows Sanity's answer field by field. Each module has one reader (`hero`, `seo`) that takes the page's defaults.
- `src/lib/cms/loader.ts` reads and caches the copy (`loadSiteCopy`) with `unstable_cache` and a 3 s timeout, as `src/lib/search/catalogueLoader.ts` reads the catalogue. Every render goes through the cached read, whether the CMS is on, off, or failing, so every page carries the cache tag and the period. A render on a server that is handed a cached read older than 120 seconds reads Sanity again before it goes on. A build does not, since its cache can hold an earlier build's read, and a read outside the cache there marks the page dynamic.
- `next.config.ts` sets `expireTime` to 120 seconds, so a prerendered page older than that renders before it answers.
- `src/lib/cms/webhook.ts`, behind `src/app/api/cms/revalidate/route.ts`, takes Sanity's webhook. It refuses a call with no signature or one signed more than five minutes from the present, reads at most 10 kB within five seconds, checks the signature with `@sanity/webhook`, and expires the `cms` cache tag.
- `SiteHeader` and `SiteFooter` are server components that load the copy and pass it to `Header` and `Footer`. An editor adds, removes, reorders, and relabels links and sets where each leads: a path of the site, another website, or the contact email. A link to the Library, as a path or as a full address on the site's host, shows in a group only. A path is refused when it holds a `.` or `..` segment or a percent-encoded character, since the browser or the server would read it as another path, as `/data/../library` is. `CmsLink` draws every such link, with router prefetch on for the docs pages only, since `/data`, `/data/sources`, and `/studio` render on each request.
- Three things stay in the components. A group marked as documentation lists the docs corpus's own sections. A link to `/library` is read only inside a group, and shows only in the footer while `LIBRARY_ENABLED` is on. "Privacy settings" is a button of the consent banner.
- `cms/` is the Studio. `schemaTypes/` holds the three documents and `schemaTypes/modules/` the modules. The structure lists the three documents and offers no way to create, duplicate, or delete one.
- `scripts/cms-seed.ts` prints the defaults as Sanity documents for `sanity dataset import`.

### Request flow

[Who talks to what][] draws the parts.

- **What.** One GROQ query returns all three documents, with `perspective=published`.
- **When.** A page render calls `loadSiteCopy`. The answer is cached for 60 seconds under the tag `cms`. A prerendered page is fresh for the same period, is served from the cache while it renders again for up to 120 seconds, and past that renders before it answers. A page rendered on each request is handed the cached read whatever its age, so `loadSiteCopy` reads again when that read is older than 120 seconds. An instance with a warm cache asks Sanity about once a minute.
- **Revalidation.** Sanity's webhook fires on create, update, and delete of the three document types and calls `POST /api/cms/revalidate`. The route verifies the signature, expires the tag, answers, and expires the tag again ten seconds later. The next render reads Sanity again.
- **Which host.** The read goes to the live API (`<project>.api.sanity.io`). The API CDN can answer with the document as it was before the publish that fired the webhook.

### How fresh the site is

Each row is one measurement on `next build` and `next start` locally, with one instance.

| Path                                                                                        | Result                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Publish with the webhook                                                                    | The route answered in 16 ms, and the first request after it showed the new copy, rendered in 312 ms. The second expiry ran ten seconds later, and the next request rendered the page again, in 137 ms. |
| Publish with no webhook, and no request for the page in 130 s                               | The first request showed the new copy, rendered before the answer in 179 ms.                                                                                                                           |
| Publish with no webhook, and a request for the page 85 s later                              | That request was served the old page from the cache in 18 ms. The request 4 s later showed the new copy.                                                                                               |
| Publish with no webhook, and no request in 130 s for `/data`, which renders on each request | The first request showed the new copy, in 154 ms.                                                                                                                                                      |
| A build with no Sanity variables, started with them set more than 120 s after it            | The first request showed Sanity's copy, rendered before the answer in 293 ms.                                                                                                                          |

- **The three-minute bound.** With no webhook, a page rendered just before the cached read expires holds copy up to 60 seconds old, and is served for up to 120 seconds more. Past that it renders before it answers, and that render reads Sanity again. The bound is derived from those periods. The rows above measure the two sides of the 120 seconds.
- **A draft.** The site asks for published documents, and the public API returns no drafts, so a draft never shows.
- **A new instance.** The image is built with no Sanity variables, so its pages hold the built-in copy and the age of the build. An instance that starts more than 120 seconds after the build renders each page before its first answer, with Sanity's copy. One that starts sooner serves a page's built-in copy until the page is 60 seconds old, and once more to the request that starts its next render.
- **An open tab.** The header and footer are a shared layout that a client-side navigation does not fetch again, so a visitor with an open tab can see the old menus until a reload.
- **Several instances.** The webhook reaches one instance, and each keeps its own cache. The others pick the change up within the three-minute bound.
- **A cache in front.** The pages carry `Cache-Control: s-maxage=60, stale-while-revalidate=60`. A cache that stores HTML on that header adds up to two minutes, and the webhook purges only the instance's own cache.

### When Sanity does not answer

| Situation                                                        | What the visitor sees                                                                                                                   |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| No project configured                                            | The built-in copy. No request is made.                                                                                                  |
| The document does not exist                                      | The built-in copy.                                                                                                                      |
| A field is empty, missing, or past its limit                     | That field's default. The other fields come from Sanity.                                                                                |
| Sanity answers an error or times out (3 s)                       | The last copy this instance read. Before its first good read, the built-in copy.                                                        |
| Sanity is down during the build                                  | The build passes and prerenders the built-in copy.                                                                                      |
| An address is not an `https` address or a path of the site       | In the funder statement the words show as plain text. A menu link is left out. The credit line and the hero button keep their defaults. |
| The hero button leads to another website or to the Library       | The button keeps its default. Its downward arrow does not fit a new tab, and the Library may be closed.                                 |
| A link has no label, a label past its limit, or no valid address | That link is left out, and the list's other links show.                                                                                 |
| A list of links is longer than its limit                         | The links up to the limit show.                                                                                                         |
| The header buttons or the legal links hold no valid link         | That list's defaults.                                                                                                                   |
| A menu group has no label, or holds no valid link                | That group is left out, and the other groups show.                                                                                      |
| No menu group is left                                            | The default groups.                                                                                                                     |
| More than two groups are marked for the header                   | The first two that hold a link the header shows appear in the header, and the others in the footer only.                                |
| The headline holds too many lines, or one that is too long       | The default headline, whole.                                                                                                            |

A failed read logs `cms: the read failed` and is cached for the period, so the instance asks again a minute later.

An editor owns each list of links whole, so a list that holds one valid link shows that link alone. A text field falls back to its own default, and a link or a group that fails a check is left out with no default in its place.

### Content model

The proposal for the full inventory keeps the spike's shape: one singleton per page, made of modules, and collections for repeated items.

| Type                                                                                                               | Kind       | Holds                                                                        |
| ------------------------------------------------------------------------------------------------------------------ | ---------- | ---------------------------------------------------------------------------- |
| `siteSettings`                                                                                                     | Singleton  | Default SEO, funder statement, contact email and block, banner, and 404 copy |
| `navigation`                                                                                                       | Singleton  | The groups of links, the header buttons, and the legal links                 |
| `homePage`, `aboutPage`, `studioPage`, `libraryPage`, `publicationsPage`, `dataPage`, `sourcesPage`, `roadmapPage` | Singleton  | That page's modules                                                          |
| `hero`, `seo`, and one per kind of section the inventory repeats                                                   | Module     | A section's headings, body copy, and button labels                           |
| `publication`                                                                                                      | Collection | Title, authors, date, summary, cover, and file or link                       |
| `person`                                                                                                           | Collection | Authors of publications                                                      |
| `sourceProvenance`                                                                                                 | Collection | The editorial description and caveats of a curated source                    |
| `publisher`                                                                                                        | Collection | Name, short name, logo, and link of a data publisher                         |
| `legalPage`                                                                                                        | Collection | AI Transparency and other policy pages, with a last-updated date             |

- **Modules are settled against the inventory.** A section that two pages share becomes a module. A section only one page has stays a group of fields on that page's document.
- **Menus are content, and flags are code.** Editors own the links, their order, and their addresses. Feature flags (`LIBRARY_ENABLED`), the Docs menu, which comes from the docs corpus, and prefetch rules stay in the components.
- **One home for a value.** The contact email is one field. The contact button, any link of kind "contact email", and the AI policy page read it. The header and the footer read the same groups, so a label is edited once.
- **Long rich text needs a renderer.** The About sections and the AI policy would use `@portabletext/react`. The spike's funder statement is one paragraph with links, which `parseSiteCopy` narrows to runs of text.

### Roles

| Persona          | Sanity role   | Plan that has it | Tested                                                                                                                                       |
| ---------------- | ------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Developer, Admin | Administrator | Free and Growth  | Created the project, the datasets, and the webhook, invited a member, and imported the seed.                                                 |
| Editor           | Editor        | Growth           | Edited and published text, labels, links, and the contact address. Refused (401) the project's tokens, webhooks, CORS origins, and datasets. |
| Contributor      | Contributor   | Growth           | Not tested.                                                                                                                                  |

Each Administrator, Editor, and Contributor is a seat, and a Viewer is free.

An Editor cannot change the schema in the Studio. The schema is code in `cms/`, and the Studio offers no control for it.

### Settings and secrets

| Name                       | Where                                  | Secret | Value                                                                                  |
| -------------------------- | -------------------------------------- | ------ | -------------------------------------------------------------------------------------- |
| `SANITY_PROJECT_ID`        | Site: local, Cloud Run                 | No     | The project's id. Unset turns the CMS off.                                             |
| `SANITY_DATASET`           | Site: local, Cloud Run                 | No     | `development` or `production`. Defaults to `production`.                               |
| `SANITY_WEBHOOK_SECRET`    | Site: local, Cloud Run. Sanity webhook | Yes    | A random string shared with the webhook. Unset makes `/api/cms/revalidate` answer 404. |
| `SANITY_STUDIO_PROJECT_ID` | Studio: local, CI build                | No     | The project's id. Built into the Studio's JavaScript.                                  |
| `SANITY_STUDIO_DATASET`    | Studio: local, CI build                | No     | The dataset the Studio edits, `production` or `development`, one per Studio build.     |
| `SANITY_STUDIO_APP_ID`     | CI, when CI deploys the Studio         | No     | The app id of the Studio deployment to update, one per Studio.                         |
| `SANITY_AUTH_TOKEN`        | CI, when CI deploys the Studio         | Yes    | A deploy token, read by `sanity deploy`.                                               |
| `SANITY_READ_TOKEN`        | Site, only with preview                | Yes    | A Viewer token that reads drafts.                                                      |

The site reads its variables on the server when it renders, and none is exposed to the browser. The site holds no token that can write to Sanity.

Sanity itself holds the project id, two datasets, two Studio deployments, one webhook per site environment (URL, dataset, filter `_type in ["homePage", "navigation", "siteSettings"]`, projection `{_id, _type}`, the secret), and a CORS origin for each address the Studio is served from. These were set by hand in the spike. Sanity has no first-party Terraform provider, so the proposal is a checked-in script that creates the webhook and the origins through Sanity's API, run by an Administrator.

### Rollout and rollback

1. Merge the reader. With no variables set, production shows its built-in copy, and its prerendered pages take the 60-second period.
2. `infra` adds the three site variables to the dev service. Seed the `development` dataset. Check the dev site.
3. Deploy the development Studio, built from `dev` with `SANITY_STUDIO_DATASET=development`. Add the dev webhook.
4. Seed the `production` dataset, set the variables on the production service, and add its webhook.
5. Deploy the production Studio, built from `main` with `SANITY_STUDIO_DATASET=production`.
6. Invite the editors and give them the production Studio's address.

Seeding is `node scripts/cms-seed.ts`, which prints the defaults as documents, and `sanity dataset import --missing`, which writes the ones that do not exist. Editors then open the Studio on the current copy. Between a deploy and the seeding the site shows its built-in copy, since every field falls back.

A schema change merges on the site first, since the reader ignores a field it does not ask for, and the Studio of that environment is deployed after it. `sanity deploy` asks for a hostname on a Studio's first deploy and prints an app id. `cms/sanity.cli.ts` reads it from `SANITY_STUDIO_APP_ID` as `deployment.appId`, so each Studio's later deploys name their own. CI needs a job that typechecks and builds `cms/`, which the site's lint and typecheck leave out.

Rollback is removing `SANITY_PROJECT_ID` from the service. The next revision makes no request to Sanity and shows the built-in copy from its first request. A bad edit is rolled back in the Studio, which keeps each document's versions for 90 days on Growth.

### Test plan

Run locally against a throwaway Sanity project on the Growth trial, with one Administrator and one Editor account.

Passed:

- `just check`: provenance, lint, typecheck, test, build, and the Studio replays.
- As an Editor in the Studio: change the hero headline and button label, the contact address, and the funder statement with a new link in it, add a legal link to another website, publish each, and see each on the site.
- A required field left empty is refused at publish.
- A webhook sent by Sanity itself to the local server, on the dev server and on a production build.
- The route refuses a wrong secret, a changed body, and a missing signature with 401, and answers 404 with no secret set. Unit tests cover those, a signature ten minutes from the present, one as old as Sanity's last retry (accepted), a body over 10 kB (413), a body that stays open (400), and the second expiry after the answer.
- The periodic refresh alone, on a production build: a prerendered page asked for inside its 120 seconds, one left alone past them, and a page rendered on each request left alone past them.
- A build with no Sanity variables, served with them set, as the Docker image is built and run.
- A build and a server with a project id that does not exist. The build passes and every page shows the built-in copy.
- A build over the cache an earlier build left, with a read older than two minutes in it. The build reads nothing outside the cache, and `/docs/[...slug]` stays static.
- The parser, the cache, the cached failure, the last-copy fallback, and the webhook, in 31 unit tests in `src/lib/cms/test`.
- The limits at their bounds, with no clipping in the hero at 1440 by 900 and 1280 by 720, and no overlap in the header or overflow in the footer from 1440 to 390 px wide.

Not tested, and why:

- **Several server instances.** The local server is one process.
- **A cache in front of the site.** There is no Cloudflare locally.
- **An instance that starts within 120 seconds of its build.** The local server started later than that.
- **Work after the response on Cloud Run.** A page served from the cache renders again once the response is sent, and the webhook's second expiry runs ten seconds after its answer. Cloud Run can withhold CPU from an instance between requests, which delays both.
- **The Contributor role, and an Editor trying to deploy a Studio.** One low-privilege account was available, and no Studio was deployed.
- **`sanity deploy`.** It publishes a Studio at a public address, which waits for the decision on who deploys. The Studio was built with `sanity build` and run with `sanity dev`.
- **An image on a page.** The spike has no image field.
- **A network failure to Sanity on a running server.** The unknown-project test exercises an HTTP error on a real server. A read Sanity leaves unanswered for three seconds and a failed request are covered by unit tests with a stubbed `fetch`.
- **A render under way when the webhook arrives.** The second expiry rests on Next's source, where a cached page is dated when it is stored, a route's tag expiry applies when the route answers, and one made in `after` when that task ends. No run reproduced the race it closes.
- **Sanity's retry of a failed webhook.** The five-minute limit on a signature's age rests on Sanity's documented policy of two retries at 30-second intervals.
- **A refresh in the background followed by an outage.** The loader keeps the copy of a read no render consumed, and no unit test reaches that path.

### Run it locally

```sh
# The Studio
cd cms
cp .env.example .env        # set SANITY_STUDIO_PROJECT_ID and SANITY_STUDIO_DATASET
pnpm install
pnpm exec sanity login
pnpm dev                    # http://localhost:3333

# In a second shell, from the repository root: seed the dataset with the site's copy
node scripts/cms-seed.ts > /tmp/dfo-cms-seed.ndjson
(cd cms && pnpm exec sanity dataset import /tmp/dfo-cms-seed.ndjson --dataset development --missing)

# The site, from the repository root
SANITY_PROJECT_ID=<id> SANITY_DATASET=development just dev
```

[At a glance]: #at-a-glance
[Who talks to what]: #who-talks-to-what
[Proposed approach]: #proposed-approach
[Questions for ONE Data]: #questions-for-one-data
[Settled by Ode]: #settled-by-ode
[Requests to ONE Data]: #requests-to-one-data
[Screenshots]: #screenshots
[The home page, region by region]: #the-home-page-region-by-region
[Reference]: #reference
[What the spike builds]: #what-the-spike-builds
[Request flow]: #request-flow
[How fresh the site is]: #how-fresh-the-site-is
[When Sanity does not answer]: #when-sanity-does-not-answer
[Content model]: #content-model
[Roles]: #roles
[Settings and secrets]: #settings-and-secrets
[Rollout and rollback]: #rollout-and-rollback
[Test plan]: #test-plan
[Run it locally]: #run-it-locally
