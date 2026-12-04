import { Link } from 'react-router-dom';
export default function Landing() {
  return (
    <main className="center-screen">
      <div className="card landing">
        <h1>Retail CRM</h1>
        <p className="muted">Choose how you sign in.</p>
        <div className="portal-grid">
          <Link className="portal-card" to="/admin/login"><b>Admin</b><span>Whole chain: branches, managers, all customers, analytics</span></Link>
          <Link className="portal-card" to="/manager/login"><b>Branch manager</b><span>Your branch only: customers, follow-ups, sales</span></Link>
        </div>
      </div>
    </main>
  );
}
