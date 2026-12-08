const firebaseConfig = {
  apiKey: "AIzaSyBYpLEEMjIZ7mV8QcsSYNUeXqhKshyvHXA",
  authDomain: "steamstore-uleam.firebaseapp.com",
  projectId: "steamstore-uleam",
  storageBucket: "steamstore-uleam.firebasestorage.app",
  messagingSenderId: "26251486733",
  appId: "1:26251486733:web:3fd4d2ccdb024195111744",
  measurementId: "G-GM3S01TL78"
};

firebase.initializeApp(firebaseConfig);

const auth = firebase.auth();
const db = firebase.firestore();

const DOMINIOS_PERMITIDOS = ["@live.uleam.edu.ec", "@uleam.edu.ec"];
const CLOUDINARY_CONFIG = {
  cloudName: "gloj2hgk",
  uploadPreset: "steamstore_uleam"
};
