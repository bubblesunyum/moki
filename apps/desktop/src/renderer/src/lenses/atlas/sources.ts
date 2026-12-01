/* Atlas lens source config: which Notion data source to map and which
 * property names to read. The lens stays general — the GREATER beta below
 * is one pointing, not the shape of the code. Missing properties degrade
 * quietly (empty text, no arrows), so a differently-shaped database still
 * renders. */

export interface AtlasFieldNames {
  /** Row name, e.g. 'Component'. */
  title: string
  /** Select/status label, e.g. 'Status'. */
  status: string
  /** One-line summary shown on the tile, e.g. 'Glance'. */
  glance: string
  /** Next step shown on the tile, e.g. 'Up next'. */
  next: string
  /** Relation to the rows this one waits on, e.g. 'Depends on'. */
  dependsOn: string
  /** Owner names, e.g. 'Owner'. */
  owner: string
  /** Numeric sort within a column, e.g. 'Order'. */
  order: string
}

export interface AtlasSourceConfig {
  /** Notion data source (collection) id, dashed UUID. */
  dataSourceId: string
  /** Map header, e.g. 'GREATER beta'. */
  title: string
  /** Final sink tile label, e.g. 'Beta launch'. */
  launchLabel: string
  fields: AtlasFieldNames
  /** Rich-text fields shown in the zoomed detail, e.g. ['Now','Left','Source']. */
  detailFields: string[]
}

export const GREATER_BETA: AtlasSourceConfig = {
  dataSourceId: '41e27adf-afd7-81c3-9b69-000b07e9de0c',
  title: 'GREATER beta',
  launchLabel: 'Beta launch',
  fields: {
    title: 'Component',
    status: 'Status',
    glance: 'Glance',
    next: 'Up next',
    dependsOn: 'Depends on',
    owner: 'Owner',
    order: 'Order'
  },
  detailFields: ['Now', 'Left', 'Source']
}
