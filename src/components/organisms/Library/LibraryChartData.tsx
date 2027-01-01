import JsonLd from '@/components/atoms/JsonLd/JsonLd';
import { CardData } from '@/components/organisms/CardData/CardData';
import type { LibraryChartData as ChartData } from '@/lib/library/chartData';

export const downloadName = (data: ChartData): string => data.label ?? data.measure;

export const LibraryChartData = ({
    data,
    downloadInRow = false,
}: {
    data: ChartData;
    downloadInRow?: boolean;
}): React.JSX.Element => (
    <>
        {data.dataset ? <JsonLd data={data.dataset} /> : null}
        <CardData
            data={data}
            heading={data.label ? `Data for ${data.label}` : 'Data'}
            downloadName={downloadName(data)}
            source="library"
            downloadInRow={downloadInRow}
        />
    </>
);
