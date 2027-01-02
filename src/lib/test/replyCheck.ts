/**
 * The setup module of the `test` and `test:studio-replay` scripts, loaded with `--import` in every
 * test process: each reply `apisCall` receives is held to the pinned v2 contract
 * (contractReplies.ts).
 */
import { observeCalls } from '../apis/call.ts';
import { observeReply } from './contractReplies.ts';

observeCalls(observeReply);
