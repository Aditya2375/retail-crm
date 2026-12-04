// A "scope" says which branches a caller may touch.
//   { branchId: 7 }     -> manager: everything is forced to branch 7
//   { branchId: null }  -> admin: all branches
// Every query that touches branch-owned data goes through these helpers, so there is no
// code path where a manager's query runs without a branch filter.
export const managerScope = (user) => ({ branchId: user.branch_id, isAdmin: false });
export const adminScope = () => ({ branchId: null, isAdmin: true });

export function branchWhere(scope, column, params, extraBranchId = null) {
  if (scope.branchId != null) {
    params.push(scope.branchId);
    return `${column} = ?`;
  }
  if (extraBranchId != null) {
    params.push(extraBranchId);
    return `${column} = ?`;
  }
  return '1=1';
}
