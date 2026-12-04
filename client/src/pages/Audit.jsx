import { useState } from 'react';
import { api, qs } from '../api.js';
import { useFetch } from '../components/hooks.js';
import { Empty, ErrorBox, Pager, Spinner } from '../components/ui.jsx';
import { dateTime } from '../format.js';

export default function Audit() {
  const [page, setPage] = useState(1);
  const { data, error, loading, reload } = useFetch(() => api(`/api/admin/audit${qs({ page, pageSize: 50 })}`), [page]);
  return (
    <div>
      <div className="page-head"><h1>Audit log</h1></div>
      <p className="muted">Every sign-in, lockout, branch/manager change and customer export is recorded here.</p>
      <ErrorBox error={error} retry={reload} />
      <div className="card flush">
        <div className="table-wrap" tabIndex={0}><table>
          <thead><tr><th>When</th><th>User</th><th>Action</th><th>Target</th><th>Details</th><th>IP</th></tr></thead>
          <tbody>{data?.data.map((a) => <tr key={a.id}><td>{dateTime(a.at)}</td><td>{a.user_email || 'anonymous'}</td><td><code>{a.action}</code></td><td>{a.entity ? `${a.entity} #${a.entity_id ?? ''}` : '-'}</td><td className="small muted">{a.detail || ''}</td><td className="small">{a.ip}</td></tr>)}</tbody>
        </table></div>
        {!data && loading && <Spinner />}
        {data && data.data.length === 0 && <Empty>No events yet.</Empty>}
        <Pager data={data} onPage={setPage} />
      </div>
    </div>
  );
}
