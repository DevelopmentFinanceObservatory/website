export const GRAPH_NODES_PATH = '/v2/graph/node';
export const GRAPH_DETAIL_PATH = `${GRAPH_NODES_PATH}/detail`;

export const graphNodeDetailPath = (id: string, view?: 'model'): string => {
    const query = new URLSearchParams({ id });
    if (view) query.set('view', view);

    return `${GRAPH_DETAIL_PATH}?${query}`;
};

export const graphV2Enabled = (): boolean => process.env.V2_GRAPH_ENABLED === 'true';
