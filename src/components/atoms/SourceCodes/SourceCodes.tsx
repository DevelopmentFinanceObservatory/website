import { type SourceCodeGroups, sourceCodeParts } from '@/lib/sourceCodes';

/** For example "Built from World Bank codes A, B and C", each code in <code>. */
const SourceCodes = ({ codes, className }: { codes: SourceCodeGroups; className?: string }) => (
    <span className={className}>
        {sourceCodeParts(codes).map((part, index) =>
            'code' in part ? <code key={index}>{part.code}</code> : part.text,
        )}
    </span>
);

export default SourceCodes;
