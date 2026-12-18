// /llms-full.txt under /docs, where agents also ask for it: the same handler
// as /llms-full.txt, so both answer the same text and share its cache. The
// handler logs the path the client asked for. Dynamic so each read reaches
// the request log.
export const dynamic = 'force-dynamic';

export { GET } from '@/app/llms-full.txt/route';
