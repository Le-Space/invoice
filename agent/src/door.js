// Where the agent waits on this computer: a port of its own and a certificate
// for WebRTC-Direct, made once and kept, because both are part of the address
// the app remembers. @libp2p/webrtc would make itself a new certificate every
// fourteen days, and the app would then look for the agent where it is no more.
//
// The certificate is made as Le-Space/belege does it for its bridge's relay
// (bridge/src/lan-relay.js, AGPL-3.0-or-later, same author).

import { createHash, randomInt, webcrypto } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { createServer } from 'node:net';
// @peculiar/x509 does not load without it.
import 'reflect-metadata';
import * as x509 from '@peculiar/x509';

export const HOST = '127.0.0.1';

/** Long: a new certificate is a new address, and the person pastes a new line. */
const CERTIFICATE_DAYS = 3650;

/**
 * Below the ports systems hand out to outgoing connections (from 32768 on
 * Linux, 49152 on macOS and Windows), so that none of those takes it.
 */
const PORTS = Object.freeze([20_000, 32_000]);

/**
 * @typedef {{ port: number, certificate: { privateKey: string, pem: string, certhash: string } }} Door
 */

/** Multibase base64url of the certificate's sha2-256 multihash. @param {ArrayBuffer} der */
const certhashOf = (der) =>
	`u${Buffer.concat([
		Buffer.from([0x12, 0x20]),
		createHash('sha256').update(new Uint8Array(der)).digest()
	]).toString('base64url')}`;

/** P-256, as WebRTC-Direct requires. @param {Date} now */
async function newCertificate(now) {
	x509.cryptoProvider.set(/** @type {any} */ (webcrypto));
	const keys = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
		'sign',
		'verify'
	]);
	const notBefore = new Date(now);
	notBefore.setMilliseconds(0);
	const certificate = await x509.X509CertificateGenerator.createSelfSigned({
		serialNumber: Buffer.from(webcrypto.getRandomValues(new Uint8Array(8))).toString('hex'),
		name: 'CN=invoice-agent',
		notBefore,
		notAfter: new Date(notBefore.getTime() + CERTIFICATE_DAYS * 86_400_000),
		signingAlgorithm: { name: 'ECDSA', hash: 'SHA-256' },
		keys: /** @type {any} */ (keys),
		extensions: [new x509.BasicConstraintsExtension(false, undefined, true)]
	});
	const pkcs8 = Buffer.from(await webcrypto.subtle.exportKey('pkcs8', keys.privateKey));
	return {
		privateKey: [
			'-----BEGIN PRIVATE KEY-----',
			...(pkcs8.toString('base64').match(/.{1,64}/g) ?? []),
			'-----END PRIVATE KEY-----'
		].join('\n'),
		pem: certificate.toString('pem'),
		certhash: certhashOf(certificate.rawData)
	};
}

/** @param {string} pem @param {Date} now */
const holds = (pem, now) => new x509.X509Certificate(pem).notAfter > now;

/**
 * The agent's port and certificate, made at the first call.
 *
 * @param {ReturnType<typeof import('./state.js').openState>} state
 * @param {Date} [now]
 * @returns {Promise<Door>}
 */
export async function doorOf(state, now = new Date()) {
	const kept = await state.door();
	if (kept && holds(kept.certificate.pem, now)) return kept;
	const door = {
		port: kept?.port ?? randomInt(PORTS[0], PORTS[1]),
		certificate: await newCertificate(now)
	};
	await state.setDoor(door);
	return door;
}

/**
 * Whether the port is free for both ways in. Asked before libp2p listens: its
 * WebRTC stack (node-datachannel) ends the whole process when it cannot bind.
 *
 * @param {number} port
 */
export async function isFree(port) {
	const udp = await new Promise((resolve) => {
		const socket = createSocket('udp4');
		socket.once('error', () => socket.close(() => resolve(false)));
		socket.bind({ address: HOST, port, exclusive: true }, () => socket.close(() => resolve(true)));
	});
	const tcp = await new Promise((resolve) => {
		const server = createServer();
		server.once('error', () => resolve(false));
		server.listen({ host: HOST, port, exclusive: true }, () => server.close(() => resolve(true)));
	});
	return Boolean(udp && tcp);
}
