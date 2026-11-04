import { createCipheriv, createDecipheriv, hkdfSync } from 'node:crypto'

import { randomHex } from '@open-pencil/scene-graph/random'

export function smtpSecretVault(secret: string) {
  if (secret.length < 32) throw new Error('SMTP encryption secret unavailable.')
  const key = Buffer.from(hkdfSync('sha256', secret, 'OpenPencil Market', 'smtp-settings-v1', 32))
  return {
    seal(value: string): string {
      const iv = Buffer.from(randomHex(12), 'hex')
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
      return `${iv.toString('hex')}.${cipher.getAuthTag().toString('hex')}.${ciphertext.toString('hex')}`
    },
    open(value: string): string {
      if (!/^[a-f0-9]{24}\.[a-f0-9]{32}\.[a-f0-9]+$/.test(value))
        throw new Error('Invalid encrypted SMTP settings.')
      const [iv, tag, ciphertext] = value.split('.')
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'hex'))
      decipher.setAuthTag(Buffer.from(tag, 'hex'))
      return Buffer.concat([
        decipher.update(Buffer.from(ciphertext, 'hex')),
        decipher.final()
      ]).toString('utf8')
    }
  }
}
