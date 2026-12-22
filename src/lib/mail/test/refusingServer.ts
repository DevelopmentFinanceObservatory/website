import { createServer, type AddressInfo } from 'node:net';

/** An SMTP server that refuses every connection with a reply that quotes `address`. */
export const refusingServer = async (address: string) => {
    const server = createServer((socket) => {
        socket.on('error', () => {});
        socket.end(`554 5.7.1 <${address}> refused\r\n`);
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    return {
        env: {
            SMTP_HOST: '127.0.0.1',
            SMTP_PORT: String((server.address() as AddressInfo).port),
        },
        close: () => server.close(),
    };
};
