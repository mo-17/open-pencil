import { lookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'

import nodemailer from 'nodemailer'
import type * as v from 'valibot'

import type { smtpSecretSettingsSchema } from '../schema'

export type SMTPSettings = v.InferOutput<typeof smtpSecretSettingsSchema>
export type SMTPConnection = {
  verify(): Promise<unknown>
  send(message: { to: string; subject: string; text: string }): Promise<unknown>
  close(): void
}

export function isPublicSMTPAddress(address: string): boolean {
  const blocked = new BlockList()
  for (const [network, prefix] of [
    ['0.0.0.0', 8],
    ['10.0.0.0', 8],
    ['100.64.0.0', 10],
    ['127.0.0.0', 8],
    ['169.254.0.0', 16],
    ['172.16.0.0', 12],
    ['192.0.0.0', 24],
    ['192.0.2.0', 24],
    ['192.88.99.0', 24],
    ['192.168.0.0', 16],
    ['198.18.0.0', 15],
    ['198.51.100.0', 24],
    ['203.0.113.0', 24],
    ['224.0.0.0', 4],
    ['240.0.0.0', 4]
  ] as const)
    blocked.addSubnet(network, prefix, 'ipv4')
  return isIP(address) === 4 && !blocked.check(address, 'ipv4')
}

export async function connectSMTP(settings: SMTPSettings): Promise<SMTPConnection> {
  const addresses = await lookup(settings.host, { family: 4, all: true })
  if (addresses.length === 0 || addresses.some(({ address }) => !isPublicSMTPAddress(address))) {
    throw new Error('SMTP requires a public mail server.')
  }
  const first = addresses[0]
  // Pin the resolved public address while validating TLS against the original host.
  const transport = nodemailer.createTransport({
    host: first.address,
    port: settings.port,
    secure: settings.port === 465,
    requireTLS: true,
    tls: { servername: settings.host, rejectUnauthorized: true },
    auth: { user: settings.user, pass: settings.password },
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 12000,
    disableFileAccess: true,
    disableUrlAccess: true
  })
  return {
    verify: () => transport.verify(),
    send: (mail) => transport.sendMail({ ...mail, from: settings.from }),
    close: () => transport.close()
  }
}
