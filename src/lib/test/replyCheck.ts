/** Loaded with `--import` in every process of the `test` and `test:studio-replay` scripts. */
import { observeCalls } from '../apis/call.ts';
import { observeReply } from './contractReplies.ts';

observeCalls(observeReply);
