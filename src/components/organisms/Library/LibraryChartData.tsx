import JsonLd from '@/components/atoms/JsonLd/JsonLd';
import { CardData } from '@/components/organisms/CardData/CardData';
import type { LibraryChartData as ChartData } from '@/lib/library/chartData';

/** The name a card's data download gives the card: its label beside a
 *  canvas's tables, else what its values measure. */
export const downloadName = (data: ChartData): string => data.label ?? data.measure;

// With `downloadInRow`, the card's download sits in the action row under the
// artifact (ArtifactEmbed), and the section offers none of its own.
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
