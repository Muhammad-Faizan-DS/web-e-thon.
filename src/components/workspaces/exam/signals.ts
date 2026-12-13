/** Integrity signals the exam screen sends to `/api/attempts/{id}/events` (the server validates each one). */
export type Signal = "fullscreen_exit" | "visibility_hidden" | "window_blur" | "return" | "paste_blocked" | "tab_shortcut_blocked" | "copy_blocked" | "cut_blocked"
  | "contextmenu_blocked" | "drop_blocked" | "page_hidden" | "camera_no_face" | "camera_multiple_faces" | "camera_out_of_frame" | "camera_return"
  | "devtools_blocked" | "print_blocked" | "side_panel_open" | "text_inserted" | "extra_screen";
