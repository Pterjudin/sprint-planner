'use server';

import * as board from '@/server/board';
import * as close from '@/server/close';
import * as lists from '@/server/lists';
import { ownerAction } from '@/server/owner-action';
import * as planning from '@/server/planning';

export const addNote = ownerAction('add_note', board.addNoteInput, board.addNote);
export const editNote = ownerAction('edit_note', board.editNoteInput, board.editNote);
export const moveNote = ownerAction('move_note', board.moveNoteInput, board.moveNote);
export const returnNote = ownerAction('return_note', board.noteInput, board.returnNote);
export const archiveNote = ownerAction('archive_note', board.noteInput, board.archiveNote);
export const blockNote = ownerAction('block_note', board.blockNoteInput, board.blockNote);
export const addColumn = ownerAction('add_column', board.addColumnInput, board.addColumn);
export const renameColumn = ownerAction(
  'rename_column',
  board.renameColumnInput,
  board.renameColumn,
);
export const shiftColumn = ownerAction('shift_column', board.shiftColumnInput, board.shiftColumn);
export const removeColumn = ownerAction(
  'remove_column',
  board.removeColumnInput,
  board.removeColumn,
);
export const startSprint = ownerAction('start_sprint', board.startSprintInput, board.startSprint);
export const editSprint = ownerAction('edit_sprint', board.editSprintInput, board.editSprint);
export const closeSprint = ownerAction('close_sprint', close.closeSprintInput, close.closeSprint);
export const editGoal = ownerAction('edit_goal', board.editGoalInput, board.editGoal);
export const parkIdea = ownerAction('park_idea', lists.parkIdeaInput, lists.parkIdea);
export const settleIdea = ownerAction('settle_idea', lists.settleIdeaInput, lists.settleIdea);
export const addTodo = ownerAction('add_todo', lists.addTodoInput, lists.addTodo);
export const editTodo = ownerAction('edit_todo', lists.editTodoInput, lists.editTodo);
export const archiveTodo = ownerAction('archive_todo', lists.todoInput, lists.archiveTodo);
export const convertTodo = ownerAction('convert_todo', lists.todoInput, lists.convertTodo);
export const openPlan = ownerAction('open_plan', planning.openPlanInput, planning.openPlan);
export const editPlan = ownerAction('edit_plan', planning.editPlanInput, planning.editPlan);
export const abandonPlan = ownerAction('abandon_plan', planning.planInput, planning.abandonPlan);
export const commitPlan = ownerAction('commit_plan', planning.planInput, planning.commitPlan);
export const editHierarchy = ownerAction(
  'edit_hierarchy',
  planning.editHierarchyInput,
  planning.editHierarchy,
);
