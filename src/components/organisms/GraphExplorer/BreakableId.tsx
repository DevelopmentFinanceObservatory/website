import { Fragment } from 'react';

import { idPieces } from '@/lib/graphExplorer/idBreaks';

/** An id, code or path that may wrap only after "/", "." and "_" (`idPieces`), and breaks inside a
 *  piece only when that piece is wider than the line. */
export const BreakableId = ({ text }: { text: string }) =>
    idPieces(text).map((piece, at) => (
        <Fragment key={at}>
            {at > 0 && <wbr />}
            {piece}
        </Fragment>
    ));
