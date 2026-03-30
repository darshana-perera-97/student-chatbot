import { Routes, Route } from "react-router-dom";
import "./App.css";
import Chatbot from "./components/Chatbot";
import HomePage from "./pages/HomePage";
import StudentsPage from "./pages/StudentsPage";

function App() {
  return (
    <div className="App">
      <Chatbot />
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/students" element={<StudentsPage />} />
      </Routes>
    </div>
  );
}

export default App;
