export async function connectFirebase(config) {
  const [{ initializeApp }, authSdk, firestoreSdk] = await Promise.all([
    import('https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js'),
    import('https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js'),
    import('https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js'),
  ]);

  const app = initializeApp(config);
  const auth = authSdk.getAuth(app);
  const db = firestoreSdk.getFirestore(app);
  const boardRef = (uid) => firestoreSdk.doc(db, 'roleBoards', uid);

  return {
    onUser: (callback, onError) => authSdk.onAuthStateChanged(auth, callback, onError),
    login: () => authSdk.signInWithPopup(auth, new authSdk.GoogleAuthProvider()),
    logout: () => authSdk.signOut(auth),
    watch: (uid, callback, onError) =>
      firestoreSdk.onSnapshot(boardRef(uid), { includeMetadataChanges: true }, callback, onError),
    save: (uid, createBoard, change) =>
      firestoreSdk.runTransaction(db, async (transaction) => {
        const reference = boardRef(uid);
        const doc = await transaction.get(reference);
        const board = doc.exists() ? doc.data() : createBoard();
        change(board);
        transaction.set(reference, board);
      }),
  };
}
