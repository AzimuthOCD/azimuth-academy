"use client";

import { useRouter } from "next/navigation";
import Question from "../learn/Question.js";
import { post } from "../learn/post.js";

export default function DailyQuestion({ item }) {
  const router = useRouter();
  return (
    <Question item={item} onAnswer={(choice) => post("/api/learn/review", { item: item.id, choice })}>
      <button className="btn" type="button" onClick={() => router.refresh()}>Next</button>
    </Question>
  );
}
