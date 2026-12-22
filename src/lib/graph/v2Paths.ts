export const GRAPH_NODES_PATH = '/v2/graph/node';
export const GRAPH_DETAIL_PATH = `${GRAPH_NODES_PATH}/detail`;

export const graphNodeDetailPath = (id: string): string =>
    `${GRAPH_DETAIL_PATH}?${new URLSearchParams({ id })}`;

export const graphV2Enabled = (): boolean => process.env.V2_GRAPH_ENABLED === 'true';
