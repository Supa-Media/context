// `transactionSync` as a Durable Object's storage runs it, over a test's `sql`: a savepoint, so one may be inside another.
export const savepoints = (sql) => (work) => {
  sql.exec("SAVEPOINT together");
  try {
    const result = work();
    sql.exec("RELEASE together");
    return result;
  } catch (error) {
    sql.exec("ROLLBACK TO together");
    sql.exec("RELEASE together");
    throw error;
  }
};
