export function createSearchQueue() {
  let latest = 0;
  return {
    next() {
      latest += 1;
      return latest;
    },
    accept(id) {
      return id === latest;
    },
  };
}
