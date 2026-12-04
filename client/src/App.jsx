import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './auth.jsx';
import Layout from './components/Layout.jsx';
import { Spinner } from './components/ui.jsx';
import Login from './pages/Login.jsx';
import Landing from './pages/Landing.jsx';
import ChangePassword from './pages/ChangePassword.jsx';
import Analytics from './pages/Analytics.jsx';
import Customers from './pages/Customers.jsx';
import CustomerDetail from './pages/CustomerDetail.jsx';
import Followups from './pages/Followups.jsx';
import Branches from './pages/Branches.jsx';
import Managers from './pages/Managers.jsx';
import Audit from './pages/Audit.jsx';
import Products from './pages/Products.jsx';

const home = (u) => (u ? `/${u.role}` : '/');

// Frontend route protection. This is for UX only; the REAL protection is the backend,
// which re-checks role + branch on every API call.
function Protected({ role }) {
  const { user, ready } = useAuth();
  const loc = useLocation();
  if (!ready) return <div className="center-screen"><Spinner /></div>;
  if (!user) return <Navigate to={`/${role}/login`} replace state={{ from: loc.pathname }} />;
  if (user.role !== role) return <Navigate to={home(user)} replace />;
  if (user.must_change_password) return <Navigate to="/change-password" replace />;
  return <Layout portal={role} />;
}

function PortalRoutes({ portal }) {
  return (
    <>
      <Route index element={<Analytics portal={portal} mode="dashboard" />} />
      <Route path="customers" element={<Customers portal={portal} />} />
      <Route path="customers/:id" element={<CustomerDetail portal={portal} />} />
      <Route path="followups" element={<Followups portal={portal} />} />
      <Route path="reports" element={<Analytics portal={portal} mode="reports" />} />
    </>
  );
}

export default function App() {
  const { user, ready } = useAuth();
  return (
    <Routes>
      <Route path="/" element={ready && user ? <Navigate to={home(user)} replace /> : <Landing />} />
      <Route path="/admin/login" element={<Login portal="admin" />} />
      <Route path="/manager/login" element={<Login portal="manager" />} />
      <Route path="/change-password" element={<ChangePassword />} />
      <Route path="/admin" element={<Protected role="admin" />}>
        {PortalRoutes({ portal: 'admin' })}
        <Route path="branches" element={<Branches />} />
        <Route path="managers" element={<Managers />} />
        <Route path="audit" element={<Audit />} />
        <Route path="products" element={<Products />} />
      </Route>
      <Route path="/manager" element={<Protected role="manager" />}>
        {PortalRoutes({ portal: 'manager' })}
      </Route>
      <Route path="*" element={<main className="center-screen"><div className="card"><h1>Page not found</h1><a href="/">Go home</a></div></main>} />
    </Routes>
  );
}
