//! Every check and the sentences of `STORAGE.md` it decides. The unit test in `lib.rs` keeps this
//! table and `sentences::SENTENCES` in step: every checkable sentence has a check, every check
//! names real sentences.

use crate::Check;
use crate::checks::*;

macro_rules! check {
    ($module:ident :: $name:ident, [$($id:literal),+ $(,)?]) => {
        Check { name: stringify!($name), sentences: &[$($id),+], serial: false, run: $module::$name }
    };
    (serial $module:ident :: $name:ident, [$($id:literal),+ $(,)?]) => {
        Check { name: stringify!($name), sentences: &[$($id),+], serial: true, run: $module::$name }
    };
}

pub const CHECKS: &[Check] = &[
    // Preamble and words
    check!(
        basics::describe_names_contract_1_and_addresses,
        ["0.5", "0.7"]
    ),
    check!(basics::every_op_is_a_subcommand, ["0.8"]),
    check!(basics::serve_answers_like_one_shot, ["0.8", "6.serve.1"]),
    check!(
        basics::malformed_places_are_bad_requests,
        ["1.place", "8.bad_request"]
    ),
    check!(basics::kinds_are_file_dir_other_none, ["1.kind"]),
    check!(basics::the_two_halves_do_not_mix, ["1.storage"]),
    check!(basics::a_token_handed_back_is_the_same, ["1.token"]),
    check!(basics::cursors_are_text, ["1.cursor"]),
    check!(basics::record_places_are_separate, ["1.record-place"]),
    check!(basics::rows_are_overwritten_and_queried, ["1.row"]),
    check!(basics::a_place_has_facets_from_sources, ["1.facet"]),
    // Rules
    check!(rules::overview_lists_one_level, ["2.1", "1.level"]),
    check!(rules::listing_stops_at_the_limit_and_says_at_least, ["2.2"]),
    check!(rules::probe_stops_at_the_budget, ["2.2"]),
    check!(rules::count_stops_at_its_cap, ["2.2", "5.rows.where.input"]),
    check!(rules::look_at_a_dir_does_not_descend, ["2.1", "2.3"]),
    check!(
        rules::metadata_operations_do_not_read_bytes,
        ["2.4", "8.unreadable"]
    ),
    check!(rules::read_and_content_carry_the_token_they_read, ["2.6"]),
    check!(
        rules::noise_places_answer_noise,
        ["2.7", "1.noise", "8.noise"]
    ),
    check!(
        rules::noise_is_neither_listed_nor_entered,
        ["2.7", "1.noise"]
    ),
    check!(rules::deleting_the_cache_area_changes_no_answer, ["2.8"]),
    check!(rules::a_changed_directory_is_listed_again, ["2.8", "4.s2"]),
    check!(
        rules::every_answer_is_a_json_object_with_a_fixed_reason,
        ["2.10", "8.1", "8.2", "8.bad_request"]
    ),
    // Concurrency and interruption (2.9)
    check!(concurrency::two_writers_of_one_file, ["2.9.1", "2.5"]),
    check!(concurrency::two_writers_of_one_directory, ["2.9.1", "2.5"]),
    check!(concurrency::two_movers_onto_one_place, ["2.9.1", "2.5"]),
    check!(concurrency::two_removers_of_one_place, ["2.9.1", "2.5"]),
    check!(
        concurrency::two_putters_with_one_expected_cursor,
        ["2.9.1", "5.s5"]
    ),
    check!(concurrency::two_holders_of_one_place, ["2.9.1", "6.hold.1"]),
    check!(
        concurrency::a_serve_session_keeps_no_lock_after_a_write,
        ["2.9.1", "6.serve.1"]
    ),
    check!(
        concurrency::concurrent_appends_and_puts_lose_nothing,
        ["2.9.1", "5.s1"]
    ),
    check!(
        interruption::a_killed_directory_write_leaves_nothing,
        ["2.9.2"]
    ),
    check!(
        interruption::a_killed_directory_replacement_keeps_the_old,
        ["2.9.2"]
    ),
    check!(interruption::a_killed_stdin_write_leaves_nothing, ["2.9.2"]),
    check!(interruption::a_killed_removal_is_whole, ["2.9.2"]),
    check!(
        interruption::a_killed_move_onto_a_directory_is_whole,
        ["2.9.2"]
    ),
    check!(interruption::killed_moves_are_whole, ["2.9.2"]),
    check!(
        interruption::a_killed_carry_is_finished_or_undone_by_the_next_write,
        ["4.keep.5", "2.9.2"]
    ),
    check!(interruption::a_killed_append_leaves_no_half_file, ["2.9.2"]),
    check!(interruption::a_killed_rows_put_is_whole, ["2.9.2", "5.s5"]),
    check!(interruption::a_killed_hold_is_whole, ["2.9.2"]),
    // A place's description
    check!(places::descriptions_have_the_contract_shape, ["3.1", "3.2"]),
    check!(places::a_dir_size_is_its_entry_count, ["3.4"]),
    check!(places::facets_are_named_and_listed, ["3.5", "3.6"]),
    check!(
        places::facets_of_an_unreadable_dir_need_no_listing,
        ["3.8.1"]
    ),
    check!(
        places::placeholders_need_a_sync_service,
        [
            "3.8.2",
            "4.read.elsewhere",
            "4.deep.7",
            "7.placeholder",
            "8.elsewhere"
        ]
    ),
    check!(places::costlier_facets_come_only_when_asked, ["3.9"]),
    // The content half
    check!(
        places::glance_describes_each_place_and_none_for_missing,
        ["4.glance.input", "4.glance.answer"]
    ),
    check!(
        places::overview_pages_with_more_after_and_defaults_to_200,
        ["4.overview.input", "4.overview.answer", "4.s2"]
    ),
    check!(
        places::probe_counts_files_dirs_and_bytes,
        ["4.probe.answer"]
    ),
    check!(
        places::probe_budget_defaults_to_500,
        ["4.probe.input", "2.2"]
    ),
    check!(
        places::look_answers_same_changed_and_gone,
        ["4.look.input", "4.look.answer", "3.11"]
    ),
    check!(
        places::look_takes_expectations_from_a_table,
        [
            "4.look.input",
            "4.look.answer",
            "4.look.rows.3",
            "4.look.rows.4",
            "4.look.rows.5",
            "5.s7.look"
        ]
    ),
    check!(
        places::look_from_a_table_pages_by_key,
        ["4.look.rows.1", "4.look.answer"]
    ),
    check!(places::look_from_a_table_changes_no_row, ["4.look.rows.2"]),
    check!(
        places::an_empty_expectation_holds_while_nothing_is_there,
        ["4.look.empty", "4.look.input"]
    ),
    check!(
        places::a_directory_token_stands_for_its_own_level,
        ["4.look.dir"]
    ),
    check!(
        places::overview_sorts_by_name_bytes_mixing_dirs_and_files,
        ["4.s1", "4.s2"]
    ),
    check!(places::overview_names_the_noise_it_left_out, ["4.s3"]),
    check!(
        places::probe_reports_top_level_markers,
        ["4.s4", "4.probe.answer"]
    ),
    check!(places::describe_lists_no_whole_library_operation, ["4.s11"]),
    // A deep look
    check!(
        deep::an_unchanged_directory_keeps_its_deep_token,
        [
            "1.deep-token",
            "4.look.deep.input",
            "4.look.deep.answer",
            "4.deep.1"
        ]
    ),
    check!(
        deep::a_change_far_down_changes_the_deep_token,
        ["4.deep.2", "4.look.deep.answer", "4.look.dir"]
    ),
    check!(
        deep::deep_tokens_follow_files_added_removed_and_renamed,
        ["4.deep.2"]
    ),
    check!(
        deep::what_the_rule_leaves_out_does_not_change_the_deep_token,
        ["4.deep.3", "4.look.deep.input", "4.s9"]
    ),
    check!(
        deep::only_a_deep_token_compares_with_a_deep_token,
        ["4.deep.5", "4.look.empty"]
    ),
    check!(
        deep::a_file_in_a_deep_look_is_compared_as_usual,
        ["4.deep.4"]
    ),
    check!(
        deep::a_deep_look_stops_at_its_file_limit,
        [
            "4.look.deep.too-many",
            "4.deep.6",
            "4.look.deep.input",
            "8.too_many",
            "2.2"
        ]
    ),
    check!(
        deep::a_deep_look_takes_expectations_from_a_table,
        ["4.look.deep.input", "4.look.deep.answer", "4.look.rows.3"]
    ),
    check!(
        deep::a_deep_look_reads_no_content,
        ["2.4.deep", "4.deep.1", "8.unreadable"]
    ),
    check!(
        deep::a_deep_look_works_in_a_record_place,
        ["4.s12", "4.s13", "4.s15"]
    ),
    check!(deep::a_racy_deep_edit_is_seen, ["4.deep.8"]),
    check!(
        reads::changed_without_a_cursor_gives_the_current_one,
        ["4.changed.input"]
    ),
    check!(
        serial changes::changed_cannot_say_without_a_reliable_cursor,
        ["4.changed.answer", "8.cannot_say"]
    ),
    check!(
        serial changes::changed_reports_a_change_after_the_cursor,
        ["4.changed.answer", "4.s6", "2.3"]
    ),
    check!(serial changes::changed_stops_at_its_limit, ["2.2"]),
    check!(
        serial changes::changed_cannot_say_for_another_folder,
        ["4.changed.answer", "8.cannot_say"]
    ),
    check!(
        serial subscribe::changed_answers_within_its_budget,
        ["4.changed.input", "4.changed.answer", "4.budget"]
    ),
    check!(
        serial subscribe::subscribe_is_cannot_say_without_a_reliable_cursor,
        ["6.subscribe.7", "8.cannot_say"]
    ),
    check!(
        serial subscribe::subscribe_sends_what_changes_until_cancelled,
        ["6.subscribe.1", "6.serve.2", "6.serve.3"]
    ),
    check!(
        serial subscribe::subscribe_covers_the_gap_from_its_cursor,
        ["6.subscribe.2"]
    ),
    check!(
        serial subscribe::a_subscribers_record_answers_changed_as_a_replay_would,
        ["4.heard.1", "4.heard.3"]
    ),
    check!(
        serial subscribe::a_subscriber_that_stops_without_warning_is_noticed,
        ["6.subscribe.5"]
    ),
    check!(serial subscribe::two_subscribers_keep_one_log, ["6.subscribe.6"]),
    check!(
        serial subscribe::the_record_is_bounded_and_overflow_is_cannot_say,
        ["6.subscribe.4"]
    ),
    check!(
        serial subscribe::a_burst_within_the_bound_is_answered_whole,
        ["4.heard.3", "6.subscribe.4"]
    ),
    check!(
        serial subscribe::deleting_the_record_changes_only_time,
        ["6.subscribe.3", "2.8"]
    ),
    check!(
        reads::file_content_is_fingerprint_token_size,
        ["4.content.file", "4.content.input", "1.content"]
    ),
    check!(
        reads::dir_content_is_manifest_fingerprint_files_token,
        ["4.content.dir", "4.content.input"]
    ),
    check!(
        reads::content_hands_back_its_manifest_in_pages,
        ["4.content.manifest", "4.content.input"]
    ),
    check!(
        reads::manifest_pages_follow_the_content_as_it_is,
        ["4.manifest.pages"]
    ),
    check!(
        reads::content_stops_at_its_file_limit,
        ["4.content.too-many", "8.too_many", "2.2"]
    ),
    check!(
        reads::content_sends_progress,
        ["4.content.progress", "6.serve.2"]
    ),
    check!(
        reads::content_rule_leaves_out_noise_and_ignored,
        ["4.s8", "4.s9", "4.write.input"]
    ),
    check!(
        reads::read_gives_bytes_and_token,
        ["4.read.input", "4.read.bytes"]
    ),
    check!(
        writes::write_places_bytes_from_a_path_or_stdin,
        ["4.write.input", "4.write.answer"]
    ),
    check!(
        writes::write_replaces_with_a_token,
        ["4.write.input", "4.write.answer"]
    ),
    check!(
        writes::write_of_a_directory_answers_its_content,
        ["4.write.answer"]
    ),
    check!(
        writes::write_refused_changes_nothing,
        ["2.5", "4.write.answer", "8.refused"]
    ),
    check!(
        writes::a_directory_over_a_directory_replaces_only_what_the_rule_counts,
        ["4.keep.1", "4.keep.3"]
    ),
    check!(
        writes::a_directory_write_that_cannot_keep_refuses_kept_out,
        ["4.keep.4", "8.kept_out", "2.5"]
    ),
    check!(
        writes::move_places_and_describes,
        ["4.move.input", "4.move.answer"]
    ),
    check!(
        writes::move_refused_changes_nothing,
        ["2.5", "4.move.answer", "8.refused"]
    ),
    check!(
        writes::remove_takes_it_away,
        ["4.remove.input", "4.remove.answer"]
    ),
    check!(
        writes::remove_refused_changes_nothing,
        ["2.5", "4.remove.answer", "8.refused"]
    ),
    check!(
        writes::remove_sends_progress,
        ["4.remove.progress", "6.serve.2"]
    ),
    // A record place's own area, and the sources of a write
    check!(
        areas::a_record_place_keeps_content_of_its_own,
        ["4.s12", "5.s10"]
    ),
    check!(areas::a_record_area_has_no_noise_and_no_holds, ["4.s13"]),
    check!(
        serial changes::a_record_area_is_never_reported_by_changed,
        ["4.s13"]
    ),
    check!(
        areas::the_facts_of_a_record_place_are_not_in_its_area,
        ["4.s14", "8.outside"]
    ),
    check!(areas::a_record_area_not_yet_written_reads_empty, ["4.s15"]),
    check!(areas::a_move_in_a_record_area_stays_in_it, ["4.s16"]),
    check!(
        areas::write_copies_between_the_content_and_a_record_place,
        ["4.s17", "4.s18", "4.write.input", "4.write.answer"]
    ),
    check!(areas::a_copy_onto_itself_is_a_bad_request, ["4.s19"]),
    check!(areas::a_bad_copy_source_names_its_side, ["4.s20"]),
    check!(
        areas::bytes_in_the_request_are_written,
        ["4.s21", "4.s22", "4.write.input"]
    ),
    check!(areas::names_storage_keeps_are_no_record_places, ["5.s12"]),
    // The record half
    check!(
        records::append_gives_one_order_per_fact,
        ["5.facts.append.input", "5.facts.append.answer", "1.fact"]
    ),
    check!(
        records::facts_since_gives_only_what_follows_the_cursor,
        ["5.facts.since.input", "5.facts.since.answer", "2.3", "2.2"]
    ),
    check!(
        records::a_long_read_gives_every_fact_once_in_order,
        ["5.facts.since.input", "5.facts.since.answer"]
    ),
    check!(
        records::a_read_from_no_cursor_counts_the_facts_files,
        ["5.facts.since.answer"]
    ),
    check!(
        records::a_facts_file_carried_in_is_read_like_any,
        [
            "5.facts.carry.question",
            "5.facts.carry.input",
            "5.facts.carry.answer",
            "5.carry.1",
            "5.carry.2",
            "5.carry.3",
            "5.carry.4"
        ]
    ),
    check!(
        records::a_carried_file_is_named_by_its_day_and_comes_from_outside,
        ["5.facts.carry.input", "5.carry.5", "5.carry.6"]
    ),
    check!(records::facts_are_only_appended, ["5.s1", "1.fact"]),
    check!(records::facts_travel_with_the_folder, ["5.s1"]),
    check!(
        records::limit_zero_gives_a_cursor_at_the_end,
        ["5.facts.since.answer"]
    ),
    check!(
        records::the_cursor_at_the_end_is_the_same_while_nothing_changes,
        ["5.facts.since.answer"]
    ),
    check!(
        records::a_cursor_that_no_longer_fits_is_refused,
        ["5.facts.since.answer"]
    ),
    check!(
        records::facts_since_with_nothing_new_survives_an_unreadable_old_day,
        ["5.facts.since.cost", "5.s2"]
    ),
    check!(
        records::each_append_is_its_own_file_under_its_day,
        ["5.s1", "5.s2"]
    ),
    check!(records::the_old_layout_is_still_read, ["5.s2"]),
    check!(
        records::a_long_file_of_the_old_layout_is_read_page_by_page,
        ["5.s2", "5.facts.since.input"]
    ),
    check!(records::a_late_linked_file_is_still_given, ["5.s1", "5.s2"]),
    check!(
        records::rows_put_then_get_round_trips,
        [
            "5.rows.put.input",
            "5.rows.put.answer",
            "5.rows.get.input",
            "5.rows.get.answer"
        ]
    ),
    check!(
        records::rows_under_pages_by_prefix,
        ["5.rows.under.input", "5.rows.under.answer", "2.2"]
    ),
    check!(
        records::rows_where_pages_and_counts,
        ["5.rows.where.input", "5.rows.where.answer"]
    ),
    check!(
        records::rows_reset_drops_rows_and_cursor,
        ["5.rows.reset.question", "5.rows.reset.answer"]
    ),
    check!(
        records::rows_are_a_cache_that_can_be_deleted,
        ["5.s3", "2.8"]
    ),
    check!(
        records::rows_put_with_a_wrong_expectation_changes_nothing,
        ["2.5", "5.s5", "8.refused"]
    ),
    check!(records::rows_and_cursor_change_in_one_commit, ["5.s5"]),
    check!(records::fields_are_at_most_four_strings_per_table, ["5.s6"]),
    check!(records::there_is_no_query_operation, ["5.s8"]),
    // Other operations
    check!(others::init_makes_the_areas_once, ["6.init.1", "6.init.2"]),
    check!(
        others::describe_says_what_the_provider_is,
        ["6.describe.1", "0.5"]
    ),
    check!(
        others::noise_is_listed_added_and_removed,
        ["6.noise", "1.noise"]
    ),
    check!(others::holds_block_other_writers, ["6.hold.1", "8.held"]),
    check!(others::held_places_are_marked, ["6.hold.2"]),
    check!(
        others::one_hold_covers_several_places,
        ["6.hold.4", "8.held"]
    ),
    check!(
        others::the_declaration_is_kept_whole,
        ["6.declaration.1", "1.storage"]
    ),
    check!(others::no_declaration_reads_null, ["6.declaration.2"]),
    check!(
        others::a_declaration_write_holds_to_its_expectation,
        ["6.declaration.3", "2.5", "2.9.1", "8.refused"]
    ),
    check!(
        others::the_noise_list_is_apart_from_the_declaration,
        ["6.declaration.4"]
    ),
    check!(serial others::a_hold_expires, ["6.hold.1", "6.hold.2"]),
    check!(others::serve_echoes_ids, ["6.serve.1"]),
    check!(others::serve_cancels_by_id, ["6.serve.3", "8.cancelled"]),
    check!(
        others::a_cancelled_write_places_nothing,
        ["6.serve.3", "2.9.2", "8.cancelled"]
    ),
    // The local folder's facets and token
    check!(local::the_fs_facet_is_always_there, ["7.fs"]),
    check!(local::the_fs_path_comes_when_asked, ["7.fs.path", "3.9.2"]),
    check!(local::the_macos_facet_reads_its_attributes, ["7.macos"]),
    check!(
        local::the_token_moves_with_size_mtime_ctime_and_inode,
        ["7.token.1", "3.12"]
    ),
    check!(local::a_racy_same_size_edit_is_seen, ["7.racy"]),
    check!(
        local::a_written_token_is_same_until_a_change,
        ["7.racy", "4.write.answer"]
    ),
    // Failures
    check!(
        failures::listing_a_missing_or_file_place_fails,
        ["8.no_such_place", "8.not_a_dir"]
    ),
    check!(failures::reading_a_dir_is_not_a_file, ["8.not_a_file"]),
    check!(
        failures::places_below_a_link_or_in_the_record_area_are_outside,
        ["8.outside"]
    ),
    check!(
        failures::an_unreadable_dir_does_not_stop_the_rest,
        ["8.unreadable"]
    ),
];
