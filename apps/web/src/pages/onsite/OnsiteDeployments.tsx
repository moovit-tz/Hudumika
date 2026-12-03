import React, { useEffect, useState } from 'react';
import { PageHeader } from '../../components/PageHeader.js';
import { Button } from '../../components/ui/button.js';
import { Badge } from '../../components/ui/badge.js';
import { apiFetch } from '../../lib/api.js';
import type { OnsiteDeployment } from '@hudumika/types';
import { Icon } from '../../components/Icon.js';
import { Link } from '../../lib/router.js';
import './Onsite.css';

export function OnsiteDeployments() {
  const [deployments, setDeployments] = useState<OnsiteDeployment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    apiFetch('/v1/onsite/deployments')
      .then(setDeployments)
      .catch((err: any) => setError(err.message ?? 'Failed to load deployments'))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="onsite-page">
      <PageHeader
        crumbs={['Onsite', 'Deployments']}
        titlePlain="Deployment"
        titleEm="history"
        subtitle="Review builds, branch deployments, failures, and rollbacks."
      />

      {loading ? (
        <div className="onsite-card">
          <p style={{ color: 'var(--ink3)' }}>Loading deployment logs…</p>
        </div>
      ) : error ? (
        <div className="onsite-card">
          <p style={{ color: 'var(--red)' }}>Error: {error}</p>
        </div>
      ) : deployments.length === 0 ? (
        <div className="onsite-card" style={{ textAlign: 'center', padding: '3rem 1.5rem' }}>
          <Icon name="gitBranch" size={48} style={{ color: 'var(--ink3)', margin: '0 auto 1rem auto' }} />
          <h3>No deployment history recorded yet</h3>
          <p style={{ color: 'var(--ink3)', marginBottom: '1.5rem' }}>
            Trigger your first deployment from the Applications section.
          </p>
          <Link to="/onsite/applications">
            <Button variant="outline">
              <Icon name="layers" size={16} /> View Applications
            </Button>
          </Link>
        </div>
      ) : (
        <div className="onsite-card">
          <div className="onsite-table-wrapper">
            <table className="onsite-table">
              <thead>
                <tr>
                  <th>Deployment ID</th>
                  <th>Branch / Tag</th>
                  <th>Commit Message</th>
                  <th>Trigger</th>
                  <th>Status</th>
                  <th>Queued Time</th>
                </tr>
              </thead>
              <tbody>
                {deployments.map((d) => (
                  <tr key={d.id}>
                    <td className="onsite-mono" style={{ fontWeight: 600 }}>
                      {d.id.substring(0, 8)}
                    </td>
                    <td>
                      <div className="onsite-mono">{d.branch || 'main'}</div>
                    </td>
                    <td style={{ maxWidth: '300px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {d.commit_message || 'Manual build trigger'}
                    </td>
                    <td>
                      <Badge variant="gray">
                        {d.trigger}
                      </Badge>
                    </td>
                    <td>
                      <Badge variant={d.status === 'succeeded' ? 'success' : d.status === 'failed' ? 'error' : 'warning'}>
                        {d.status}
                      </Badge>
                    </td>
                    <td style={{ color: 'var(--ink3)', fontSize: '0.8125rem' }}>
                      {new Date(d.queued_at).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
