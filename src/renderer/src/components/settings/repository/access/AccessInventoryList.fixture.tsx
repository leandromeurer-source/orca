import type { AccessItemView } from '../../../../../../shared/access/access-item'
import { defineFixture } from '../../../../component-fixtures/component-fixture'
import { AccessInventoryList } from './AccessInventoryList'

function item(alias: string, extra: Partial<AccessItemView> = {}): AccessItemView {
  return {
    id: `access_${alias}`,
    projectPath: '/repos/acme-web',
    alias,
    kind: 'secret',
    purpose: 'Send the weekly report e-mail',
    accessLevel: 'write',
    owner: 'Ana',
    status: 'active',
    expiresOn: '2027-09-30',
    reviewOn: '2027-06-30',
    createdAt: '2027-01-01T12:00:00Z',
    updatedAt: '2027-01-01T12:00:00Z',
    attention: [],
    ...extra
  }
}

export const filled = defineFixture({
  width: 620,
  render: () => (
    <AccessInventoryList
      result={{
        items: [
          item('MAIL_API_KEY'),
          item('warehouse', {
            kind: 'connector',
            accessLevel: 'read_only',
            purpose: 'Read sales totals',
            status: 'expired',
            expiresOn: '2026-12-31',
            attention: ['expired', 'no_review'],
            reviewOn: null
          }),
          item('docs-server', { kind: 'mcp', attention: ['review_due'], reviewOn: '2027-01-20' }),
          item('old-deploy-host', { kind: 'paired_host', status: 'revoked' })
        ],
        undeclared: [{ projectPath: '/repos/acme-web', name: 'DATABASE_URL' }],
        unchecked: []
      }}
    />
  )
})

export const empty = defineFixture({
  width: 620,
  render: () => <AccessInventoryList result={{ items: [], undeclared: [], unchecked: [] }} />
})
