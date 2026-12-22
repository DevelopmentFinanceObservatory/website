# Editing the site

This guide is for the people at ONE Data who edit the text, links, and images of the Development Finance Observatory site. Editing happens in the Sanity Studio, at the address an Administrator sends with the invitation to the Editor role. Sign in with the account the invitation went to.

## What you can edit

The Studio lists one document for each page, and the publications:

| Document            | What it holds                                                                                                                                                            |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Home page           | The hero's headline and its phone version, the introduction, the button, and the credit line, and the page's title and description                                       |
| About page          | The hero, the five sections, the three figures with their sources, and the three audience cards                                                                          |
| AI policy page      | The heading, the date of the last change, and the policy                                                                                                                 |
| Publications page   | The heading and introduction of `/about/publications`                                                                                                                    |
| Studio page         | The tab title of `/studio`, the landing's eyebrow, heading, and introduction, the example prompts it draws three from, and the message a guest reads after the free ones |
| Data page           | The heading and introduction of `/data`, the searches suggested under its prompt and the home page's, and the labels of the two figures beside them                      |
| Sources page        | The heading and introduction of `/data/sources`                                                                                                                          |
| Roadmap page        | The heading and introduction of `/data/roadmap`, and the words of its request form                                                                                       |
| Library page        | The heading, introduction, search, filter, and column text of `/library`, its empty states, and the labels on each artifact page                                         |
| Navigation          | The header menus and buttons, the footer columns, and the legal links                                                                                                    |
| Site settings       | The footer's funder statement and contact block, the contact email, the title and description of pages without their own, and the image a link to them shows             |
| Publications (list) | One document per publication: title, authors, date, summary, cover, report link, and its place in the list                                                               |

The page documents also hold the title and description that search results and link previews show, apart from the Studio page, where the tab title and the introduction serve. Developers make everything else: the layout, which sections a page has and their order, new pages, the figures and lists that come from the data, the Library's artifacts, the docs pages and their menu, and error messages. Ask the DFO team for a change to any of them.

## Making a change

1. **Edit.** Open the document and change a field. The Studio saves a draft as you type. Everyone in the same document shares the draft and sees each other's edits as they are made, and Publish sends the whole draft.
2. **Check.** Open Presentation in the Studio's top bar. It shows the site beside the document with your draft in place, and a click on a piece of text opens its field. The menu at the top right switches the page between the drafts and the published site. Presentation is in the top bar once the site is set up for preview. Until then the Studio's own checks are the only check before Publish, and the site shows the change after it publishes.
3. **Publish.** Press Publish at the foot of the document. Each document publishes on its own.

A publish shows on the site within about two minutes. The first visitor to a page nobody has opened for a while can see the old text, and the visitors after them the new text a minute later. Someone with the site already open sees new menus after reloading the page. Search engines and link previews show a new title, description, or share image once they fetch the page again, which can take days.

To undo a publish, open the document's history in the Studio, restore an earlier version, and publish it. The project's Sanity plan keeps 90 days of history.

## Rules the Studio checks

- **Length.** Many fields state their limit under their name, and a field past its limit shows a red mark with the limit. A headline line is measured by its width on the page, so a line with wide letters, such as W and M, holds fewer than 20.
- **Links.** A menu link leads to a page of the site picked from a list, to another website by an address starting with `https://`, or to the contact email, which is set once in Site settings. A link to the Library sits inside a menu group. A hero's button leads to a section of its page or to a page of the site. Every other link, in text, a credit line, a figure's source, or a publication, is an address starting with `https://`.
- **Placeholders.** The guest message on the Studio page holds `{count}` where the number of free prompts goes, and the Library page's snapshot line holds `{date}` where the date goes. Keep each where the number or the date belongs. The guest message holds no other digit, since the number of free prompts is set in the code.
- **Images.** A publication cover is at least 840 by 1200 pixels, in JPEG, PNG, or WebP, or an SVG drawn at the same proportions of 7 by 10. The share image in Site settings is at least 1200 by 630 pixels, in JPEG, PNG, or WebP, with text that describes it for people who cannot see it. After an upload, the image's crop and hotspot tool sets what the box shows.
- **Publications.** Keep at least one publication published, since the site needs one to deploy.

## When the site refuses a document

The site checks every document with the same rules as the Studio. The Studio holds back a publish that breaks one. The field shows a red mark, the mark's message says what to change, and Publish stays greyed out.

![A headline line marked in red in the Studio, with the messages that it is too long and wider than the panel](editing/studio-refused-field.jpg)

In Presentation, a draft that breaks a rule leaves the page on the published version, and a bar at the foot of the page names the document, the field, and the reason. In a Studio without Presentation, the site's status page, `/api/cms/copy`, names a document the site refuses, as the last paragraph of this section describes.

![Presentation with an over-long headline draft. The page keeps the published headline, and a bar at its foot reads that the page leaves out the draft of homePage because hero.lines[0] is too-long](editing/preview-refused.jpg)

The reasons the bar gives:

| Reason        | Meaning                                                                                                                                                           |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `missing`     | The field is empty, or a list has fewer items than the page needs                                                                                                 |
| `malformed`   | The field holds the wrong kind of value, such as an email address or a date that is not valid, or a placeholder is written differently from `{count}` or `{date}` |
| `too-long`    | The text is past its limit, or a headline line is wider than its row                                                                                              |
| `too-many`    | A list has more items than the page has room for                                                                                                                  |
| `not-allowed` | A link, a repeated item, a text style, or an image format the page does not take, or a digit in the guest message                                                 |
| `too-small`   | An image, or the part its crop keeps, is smaller than its box                                                                                                     |
| `wrong-shape` | An SVG cover is not drawn at 7 by 10                                                                                                                              |

A document can also reach the site in a form it refuses, for example when a rule is added after the document was published, or when someone writes it through Sanity's API. The site then keeps the last version of that document that passed, the edit does not show, and in Presentation the bar names the document. Fix the field and publish again, and the page shows the new version within about two minutes. The site's status page, `/api/cms/copy`, lists each document it refuses under `refused`.
