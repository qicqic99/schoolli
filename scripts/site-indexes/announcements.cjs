function summarizeAnnouncement(rules, registry) {
  const optionalSchools = [],
    schoolNotes = [];
  for (const entry of rules.entries) {
    const identity = {
      schoolCode: entry.schoolCode,
      level: entry.level,
      rowId: entry.rowId,
      ...(entry.branchName ? { branchName: entry.branchName } : {}),
    };
    for (const statement of entry.statements) {
      if (statement.role === 'optional')
        for (const schoolCode of statement.schools)
          optionalSchools.push({ ...identity, schoolCode, ...statement });
      if (statement.noteTags?.length)
        schoolNotes.push({
          ...identity,
          tags: statement.noteTags,
          sourceText: statement.sourceText,
          page: statement.page,
          statementId: statement.id,
        });
    }
    for (const note of entry.notes) schoolNotes.push({ ...identity, ...note });
  }
  return {
    formatVersion: 1,
    announcement: rules.announcement,
    // Regional lists and pins must not require loading the nationwide search registry.
    schools: registry.schools.filter((school) =>
      rules.entries.some(
        (entry) =>
          entry.level === school.level &&
          (entry.schoolCode === school.code ||
            entry.statements.some((statement) =>
              statement.schools.includes(school.code),
            )),
      ),
    ),
    transcription: {
      complete: rules.complete,
      transcribedRows: rules.transcribedRows.length,
      totalRows: rules.rowInventory.length,
      rowIds: rules.transcribedRows,
    },
    optionalSchools,
    schoolNotes,
  };
}
module.exports = { summarizeAnnouncement };
