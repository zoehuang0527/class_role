export async function connectFirebase(config) {
  const sdk = 'https://www.gstatic.com/firebasejs/12.6.0/';
  const [{ initializeApp }, authSdk, store] = await Promise.all([
    import(sdk + 'firebase-app.js'),
    import(sdk + 'firebase-auth.js'),
    import(sdk + 'firebase-firestore.js'),
  ]);

  const app = initializeApp(config);
  const auth = authSdk.getAuth(app);
  const db = store.getFirestore(app);
  const boardRef = store.doc(db, 'classRoleBoards', 'current');

  function watch(ref, callback, error) {
    return store.onSnapshot(ref, { includeMetadataChanges: true }, (snapshot) => {
      if (!snapshot.metadata.fromCache) callback(snapshot);
    }, error);
  }

  return {
    onUser: (callback, onError) => authSdk.onAuthStateChanged(auth, callback, onError),
    login: () => authSdk.signInWithPopup(auth, new authSdk.GoogleAuthProvider()),
    logout: () => authSdk.signOut(auth),
    watchPolicy: (callback, error) => watch(store.doc(db, 'settings', 'permissions'), (snap) => callback(snap.data() || {}), error),
    watchAdmin: (email, callback, error) => watch(store.doc(db, 'admins', email), (snap) => callback(snap.exists()), error),
    watchApplication: (uid, callback, error) => watch(store.doc(db, 'applications', uid), (snap) => callback(snap.data() || null), error),
    watchBoard: (callback, error) => watch(boardRef, (snap) => callback(snap.data()), error),
    watchRoster: (callback, error) => watch(store.collection(db, 'students'), (snap) => {
      const students = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }))
        .filter(({ id, seat }) => typeof seat === 'string' && /^[1-9]\d{0,2}$/.test(seat) && id === 'seat-' + seat);
      callback(Object.fromEntries(students.map(({ seat, name }) => [seat, name || ''])));
    }, error),
    saveBoard: (createBoard, change, seat) =>
      store.runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(boardRef);
        if (seat) {
          const student = await transaction.get(store.doc(db, 'students', 'seat-' + seat));
          if (!student.exists() || student.data().seat !== seat) {
            throw new Error('roster-seat-missing');
          }
        }
        const board = snapshot.exists() ? snapshot.data() : createBoard();
        change(board);
        transaction.set(boardRef, board);
      }),
    saveNames: async (names) => {
      const batch = store.writeBatch(db);
      for (const [seat, name] of names) {
        batch.update(store.doc(db, 'students', 'seat-' + seat), { name });
      }
      await batch.commit();
    },
  };
}
