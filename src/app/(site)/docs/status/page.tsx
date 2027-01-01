import { notFound } from 'next/navigation';

/**
 * Hidden, because everything the Status Tracker shows is placeholder copy. The URL has been passed
 * around, so it 404s. To bring it back, render the StatusTracker organism in a <main> here and put
 * Status back in the Header's Docs menu and the Footer's Docs column.
 */
const StatusPage = () => notFound();

export default StatusPage;
