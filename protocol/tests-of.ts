/** Whether a file is a test, by its name as the languages have it. */
export const isTestFile = (path: string): boolean => /(?:^|\/)(?:tests?|__tests__|spec)\/|[._](?:test|spec)\.\w+$|(?:^|\/)test_[^/]+\.py$|_test\.(?:go|py|rb|exs)$|_spec\.rb$|Tests?\.(?:java|kt|cs|swift)$/.test(path);
