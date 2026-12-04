/**
 * The words at the top of /llms.txt: what the Development Finance Observatory
 * is and is not, and which docs page answers which task. Edit this file to
 * change them; the page index below them is built from the docs corpus.
 *
 * Links are site paths and resolve against the site origin.
 */

export const LLMS_TITLE = 'Development Finance Observatory docs';

export const LLMS_SUMMARY =
    'The DFO puts development finance data (aid, debt and economic indicators) into one knowledge graph and serves it through a search, an API, an MCP server and Skills.';

export const LLMS_PREFACE = `The Development Finance Observatory (DFO) is a public service of ONE that brings figures from many sources into one knowledge graph, with the source and method of each series attached. You can search it, fetch a dataset as a table, chart or share a result, and read the documentation of each source and method.

The DFO is not a forecast, a ranking of countries or a source of its own statistics. Every figure comes from a named upstream publisher, and each dataset page says which one. Ask the DFO for data and cite the source it returns.

Which page answers which task:

- Find data and answer a question with it: [Use the website](/docs/start/use-the-website.md) and [where the numbers come from](/docs/data/where-the-numbers-come-from.md).
- Learn how an answer is made, and when there is none: [How the DFO answers a question](/docs/data/how-the-dfo-answers.md) and [When the DFO cannot answer](/docs/data/when-it-cannot-answer.md).
- Call the API from code: the [SDK quickstart](/docs/start/quickstart.md), [conventions](/docs/api/conventions.md) and [Use a download in your code](/docs/build/use-a-download-in-code.md).
- Connect an assistant over MCP: [Connect an assistant](/docs/start/connect-an-assistant.md).
- Teach an assistant a method with Skills: [What a skill is](/docs/start/skills.md) and [Add DFO skills to your assistant](/docs/start/add-skills.md).
- Analyse and share a result, or embed a chart: [Use the website](/docs/start/use-the-website.md) and [Embed a chart](/docs/build/embed.md).

Every page has a Markdown twin at its URL plus \`.md\`. \`/llms-full.txt\` joins all twins, and \`/docs/<section>/llms-full.txt\` joins those of one section.`;
