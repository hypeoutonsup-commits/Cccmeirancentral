import { initializeApp } from "firebase/app";
import { browserLocalPersistence, getAuth, setPersistence } from "firebase/auth";
import { getFirestore } from "firebase/firestore";
import { getStorage } from "firebase/storage";
import { FIREBASE_AUTH_DOMAIN } from "./domain.js";

const firebaseConfig = {
  apiKey: "AIzaSyAmvzdE-d1LjI4hYLHgXhQX7t-6vky96FY",
  authDomain: FIREBASE_AUTH_DOMAIN,
  projectId: "ccc-meiran-central-parish",
  storageBucket: "ccc-meiran-central-parish.firebasestorage.app",
  messagingSenderId: "593169000634",
  appId: "1:593169000634:web:0ab8f41392211811fe7a83"
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const authPersistence = setPersistence(auth, browserLocalPersistence).catch(() => {});
export const db = getFirestore(app);
export const storage = getStorage(app);